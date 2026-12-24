import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "./setup-check.mjs";

const url = "https://brigade.example";
const relay = "https://relay.example";
const config = {
  brigade: { api: 1, minApp: "0.2.0" },
  relay: { origin: relay, instance: "example" },
  signUp: "closed",
  requireVerifiedEmail: false,
};
const options = { url, owner: true, email: "verified", mobile: "relay", app: "0.10.0", relay };
const fake =
  (configuration = config, auth = null, status = "ok") =>
  async (path, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.method, undefined);
    assert.equal(init.body, undefined);
    if (path === url + "/api/config") return Response.json(configuration);
    if (path === url + "/api/auth/get-session") return Response.json(auth);
    if (path === url + "/api/health/paging") return Response.json({ status });
    throw new Error("unexpected request");
  };

test("resume from the last observed step and never register twice", async () => {
  const run = async (flags) => (await check({ ...options, ...flags }, fake())).step;
  assert.equal(await run({ owner: false }), "owner");
  assert.equal(await run({ email: undefined }), "email");
  assert.equal(await run({ app: "0.1.9" }), "app");
  assert.equal(await run({ relay: "https://elsewhere.example" }), "app");
  assert.equal(await run({ received: true }), "registration");
  const registered = { ...options, registered: true };
  assert.equal((await check(registered, fake())).receipt, "unknown");
  const done = { ...registered, received: true };
  assert.equal((await check(done, fake())).receipt, "operator-confirmed");
  assert.equal((await check(done, fake(config, null, "unknown"))).step, "paging");
  assert.equal((await check(done, fake({ ...config, relay: null }))).step, "relay");
  assert.equal(
    (await check({ ...done, mobile: "direct" }, fake({ ...config, relay: null }))).step,
    "complete",
  );
});

test("reject redirects, HTTP, unexpected session bodies, missing email and unrecognized instances", async () => {
  for (const bad of ["http://example.com", url + "/api", url + "?x", url + "#x"]) {
    assert.equal((await check({ url: bad }, fake())).step, "domain");
  }
  assert.equal((await check(options, () => Promise.reject(new Error("redirect")))).step, "config");
  assert.equal((await check(options, fake({}))).step, "config");
  assert.equal((await check(options, fake(config, {}))).step, "auth");
  assert.equal(
    (await check(options, fake({ ...config, signUpClosedBy: "no_email" }))).step,
    "email",
  );
});

test("a direct-only phone can confirm delivery while the relay check is degraded", async () => {
  const direct = { ...options, mobile: "direct", registered: true, received: true };
  const degraded = fake({ ...config, relay: null }, null, "degraded");
  assert.equal((await check(direct, degraded)).step, "paging");
  const confirmed = { ...direct, "relay-absent-only": true };
  const result = await check(confirmed, degraded);
  assert.equal(result.step, "complete");
  assert.equal(result.paging, "degraded");
  assert.equal((await check({ ...confirmed, received: false }, degraded)).receipt, "unknown");
  assert.equal(
    (await check(confirmed, fake({ ...config, relay: null }, null, "unknown"))).step,
    "paging",
  );
  assert.equal(
    (await check({ ...confirmed, mobile: "relay" }, fake(config, null, "degraded"))).step,
    "paging",
  );
});

test("explicit web-only setup requires neither phone nor relay and reports missing email", async () => {
  const result = await check(
    { ...options, email: "off", mobile: "off" },
    fake({ ...config, relay: null }),
  );
  assert.equal(result.step, "complete");
  assert.equal(result.receipt, "unavailable");
  assert.match(result.fallback, /unavailable/);
});
