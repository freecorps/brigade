import assert from "node:assert/strict";
import { test } from "node:test";
import { baseline } from "./sign-in-baseline.mjs";

test("compare retries, abandonment, interruption and expiry from the first submission", () => {
  let now = 0;
  const runs = baseline({ enabled: true, clock: () => now });
  const password = runs.start("password", "android");
  const qr = runs.start("qr", "android");
  password("submit");
  qr("submit");
  runs.start("password", "android"); // abandoned before submitting
  runs.start("qr", "android")("submit"); // interrupted
  now = 10_000;
  password("submit");
  qr("session");
  qr("expired");
  qr("ready");
  qr("submit");
  password("session");
  now = 120_000;
  password("ready");
  password("registered");
  qr("session");
  now++;
  qr("ready");
  qr("receipt"); // cannot attribute without registration
  qr("registered");
  password("receipt");
  now++;
  password("receipt");
  console.table(runs.report());
  assert.deepEqual(runs.report(), [
    {
      method: "password",
      platform: "android",
      attempts: 2,
      submissions: 2,
      sessions: 1,
      completionWithinTwoMinutes: 0.5,
      destinationMs: [120_000],
      registered: 1,
      firstPageMs: [120_001],
      receiptUnknown: 0,
    },
    {
      method: "qr",
      platform: "android",
      attempts: 2,
      submissions: 3,
      sessions: 1,
      completionWithinTwoMinutes: 0,
      destinationMs: [120_001],
      registered: 1,
      firstPageMs: [],
      receiptUnknown: 1,
    },
  ]);
});

test("off by default, ignores free text and survives clock failures", () => {
  const off = baseline();
  off.start("qr", "ios")("submit");
  assert.deepEqual(off.report(), []);
  const runs = baseline({
    enabled: true,
    clock() {
      throw new Error("unavailable");
    },
  });
  runs.start("private", "web")("submit");
  runs.start("qr", "private")("session");
  const mark = runs.start("qr", "ios");
  mark("private");
  mark("submit");
  assert.equal(runs.report().length, 1);
  assert.equal(runs.report()[0].submissions, 0);
  assert.doesNotMatch(JSON.stringify(runs.report()), /private/);
});
