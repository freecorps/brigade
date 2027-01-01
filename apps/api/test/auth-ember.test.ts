// Better Auth in Ember's `Auth` object (RFC 0017, src/auth-ember.ts), as `/auth` serves it once `AUTH_ENGINE` is
// `ember`: Brigade's rules on the object, the cookie named after the project, and D1's copy of `user` kept, by the hook
// and, when that copy is lost, by the object's alarm.
import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  runDurableObjectAlarm,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { USER_JOURNAL_TABLE } from "@freecorps/ember-auth";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  COPY_GRACE_MS,
  copyUser,
  EMBER_AUTH_PROJECT,
  findSession,
  secureCookies,
} from "../src/auth-ember.ts";
import { sessionCookie } from "./session.ts";
import { exports } from "cloudflare:workers";
import { WORKSPACE_LIMIT } from "../src/auth.ts";
import worker, { authEngine } from "../src/index.ts";

import { serveMigration } from "../src/ember-admin.ts";

const ORIGIN = "http://api.test";
const PASSWORD = "correct horse battery staple";

/** The Worker's env with the Ember engine on; a plain object, so nothing writes through to the real env. */
const ember = { ...env, AUTH_ENGINE: "ember" } as Env;

let people = 0;
const address = (name: string) => `${name.toLowerCase()}-e${++people}@example.com`;
let ips = 0;
const clientIp = () => `198.51.100.${(++ips % 250) + 1}`;

async function call(path: string, body?: unknown, cookie?: string, method = "POST") {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${ORIGIN}/auth${path}`, {
      method,
      headers: {
        Origin: ORIGIN,
        "cf-connecting-ip": clientIp(),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    ember,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** A Worker route (not `/auth`) on the Ember engine. */
async function route(
  path: string,
  cookie?: string,
  headers: Record<string, string> = {},
  init: { method?: string; body?: unknown } = {},
) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Origin: ORIGIN,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    ember,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

async function signUp(name: string, email = address(name)) {
  const up = await call("/sign-up/email", { name, email, password: PASSWORD, locale: "pt-BR" });
  expect(up.status).toBe(200);
  const { user } = (await up.json()) as { user: { id: string } };
  const signedIn = await call("/sign-in/email", { email, password: PASSWORD });
  expect(signedIn.status).toBe(200);
  return { id: user.id, email, cookie: cookieOf(signedIn) };
}

const copied = (id: string) =>
  env.DB.prepare(
    `select id, name, email, "emailVerified", locale, "createdAt", "updatedAt", "passwordResetAt" from "user" where id = ?`,
  )
    .bind(id)
    .first<{
      id: string;
      name: string;
      email: string;
      emailVerified: number;
      locale: string | null;
      passwordResetAt: number | null;
    }>();

const authObject = () => env.AUTH.getByName("auth");

const journal = () =>
  runInDurableObject(
    authObject(),
    (_instance, state) =>
      state.storage.sql
        .exec<{ n: number }>(`SELECT count(*) AS n FROM "${USER_JOURNAL_TABLE}"`)
        .one().n,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Ember engine", () => {
  test("the password precheck counts one request per sign-in and none for session reads", async () => {
    const ip = clientIp();
    const headers = { "cf-connecting-ip": ip };
    // The fourth person behind one address is still inside Brigade's sign-in limit.
    for (let i = 0; i < 4; i++) {
      const response = await route("/auth/sign-in/email", undefined, headers, {
        method: "POST",
        body: { email: address("Ana"), password: PASSWORD },
      });
      expect(response.status).toBe(401);
    }
    expect((await route("/auth/get-session", undefined, headers)).status).toBe(200);
    const counts = await runInDurableObject(authObject(), (_instance, state) =>
      state.storage.sql
        .exec('SELECT key, count FROM "rateLimit" WHERE key LIKE ?', `${ip}|%`)
        .toArray(),
    );
    expect(counts).toEqual([{ key: `${ip}|/sign-in/email`, count: 4 }]);
  });

  test("its cookies are Secure where the instance is served over HTTPS", () => {
    expect(secureCookies({ DASHBOARD_URL: "https://brigade.example.com" })).toBe(true);
    expect(secureCookies({ DASHBOARD_URL: "http://localhost:5173" })).toBe(false);
    expect(secureCookies({})).toBe(false);
  });

  test("deployed Ember Auth refuses to serve without an HTTPS dashboard origin", async () => {
    for (const value of [
      undefined,
      "http://localhost",
      "https://",
      "https://example.com/path",
      "https://example.com?x",
      "https://example.com:99999",
    ]) {
      const response = await worker.fetch(
        new Request(ORIGIN + "/auth/get-session"),
        { ...ember, SYNC_DEV_ACTOR: undefined, DASHBOARD_URL: value } as Env,
        createExecutionContext(),
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "not_configured" });
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
    expect(secureCookies({ DASHBOARD_URL: "https://example.com:443/" })).toBe(true);
    const qr = await worker.fetch(
      new Request(ORIGIN + "/app-sign-in/claim", { method: "POST" }),
      { ...ember, SYNC_DEV_ACTOR: undefined, DASHBOARD_URL: undefined } as Env,
      createExecutionContext(),
    );
    expect(qr.status).toBe(503);
    expect(await qr.json()).toEqual({ error: "unavailable" });
    for (const deployment of [
      env,
      { ...ember, SYNC_DEV_ACTOR: undefined, DASHBOARD_URL: "https://example.com" },
    ]) {
      const session = await worker.fetch(
        new Request(ORIGIN + "/auth/get-session"),
        deployment,
        createExecutionContext(),
      );
      expect(session.status).toBe(200);
      expect(await session.json()).toBeNull();
    }
  });

  test("is off unless AUTH_ENGINE says ember", () => {
    expect(authEngine(env)).toBe("d1");
    expect(authEngine(ember)).toBe("ember");
  });

  test("signs up and in on the object, with the project's cookie, and D1 gets the user's copy", async () => {
    const ana = await signUp("Ana");
    expect(ana.cookie).toMatch(new RegExp(`^${EMBER_AUTH_PROJECT}\\.session_token=`));

    const session = await call("/get-session", undefined, ana.cookie, "GET");
    expect(await session.json()).toMatchObject({ user: { id: ana.id, email: ana.email } });

    expect(await copied(ana.id)).toMatchObject({
      id: ana.id,
      name: "Ana",
      email: ana.email,
      emailVerified: 0,
      locale: "pt-BR",
    });
    // The hook wrote the copy: nothing left for the alarm.
    expect(await journal()).toBe(0);
  });

  test("a new account can reset its password and the previous session ends", async () => {
    const account = await signUp("Rui");
    const mail = vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await call("/request-password-reset", { email: account.email })).status).toBe(200);
    let token: string | null = null;
    await vi.waitFor(() => {
      for (const [line] of mail.mock.calls) {
        if (typeof line !== "string" || !line.includes("email not sent (EMAIL_LOG)")) continue;
        const message = JSON.parse(line) as { to: { email: string }; text: string };
        if (message.to.email !== account.email) continue;
        const link = /https?:\/\/\S+\/reset-password#\S+/.exec(message.text)?.[0];
        if (link) token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
      }
      expect(Boolean(token)).toBe(true);
    });
    const newPassword = "a different synthetic test password";
    expect((await call("/reset-password", { token, newPassword })).status).toBe(200);
    expect(await (await call("/get-session", undefined, account.cookie, "GET")).json()).toBeNull();
    const signIn = (password: string) => call("/sign-in/email", { email: account.email, password });
    expect((await signIn(PASSWORD)).status).toBe(401);
    const signedIn = (await (await signIn(newPassword)).json()) as { user: { id: string } };
    expect(signedIn.user.id).toBe(account.id);
    expect(signedIn.user).not.toHaveProperty("passwordResetAt");
    expect(await copied(account.id)).toMatchObject({
      emailVerified: 1,
      passwordResetAt: expect.any(Number),
    });
  });

  test("a profile change reaches D1's copy", async () => {
    const bia = await signUp("Bia");
    const updated = await call("/update-user", { name: "Bia Lima", locale: "en" }, bia.cookie);
    expect(updated.status).toBe(200);
    expect(await copied(bia.id)).toMatchObject({ name: "Bia Lima", locale: "en" });
  });

  test("Brigade's rules run on the object: a bad name is refused", async () => {
    const refused = await call("/sign-up/email", {
      name: "Eve‮",
      email: address("Eve"),
      password: PASSWORD,
    });
    expect(refused.status).toBe(400);
  });

  test("the workspaces stay Brigade's: no organization routes", async () => {
    const caio = await signUp("Caio");
    const list = await call("/organization/list", undefined, caio.cookie, "GET");
    expect(list.status).toBe(404);
  });

  test("signing out ends the session on the object", async () => {
    const dora = await signUp("Dora");
    const out = await call("/sign-out", {}, dora.cookie);
    expect(out.status).toBe(200);
    const session = await call("/get-session", undefined, dora.cookie, "GET");
    expect(await session.json()).toBeNull();
  });

  test("a copy D1 refuses fails no request: the journal keeps it for the alarm", async () => {
    const fia = await signUp("Fia");
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((query: string) => {
      if (query.includes(`insert into "user"`)) throw new Error("D1 unavailable");
      return prepare(query);
    });
    const updated = await call("/update-user", { name: "Fia Souza" }, fia.cookie);
    expect(updated.status).toBe(200);
    vi.restoreAllMocks();
    expect((await copied(fia.id))?.name).toBe("Fia");
    expect(await journal()).toBe(1);
    // Due once the grace has passed: then the alarm writes it.
    await runInDurableObject(authObject(), (_instance, state) => {
      state.storage.sql.exec(
        `UPDATE "${USER_JOURNAL_TABLE}" SET at = ?`,
        Date.now() - COPY_GRACE_MS - 1,
      );
    });
    expect(await runDurableObjectAlarm(authObject())).toBe(true);
    expect((await copied(fia.id))?.name).toBe("Fia Souza");
    expect(await journal()).toBe(0);
  });

  test("a restarted Auth object keeps the session and repairs the stale D1 copy", async () => {
    const enzo = await signUp("Enzo");
    const resetAt = Date.now() - 60_000;
    // As if the hook had died before D1 took the copy: the journal row stays, and D1 has an older name.
    await env.DB.prepare(`update "user" set name = 'stale', "updatedAt" = ? where id = ?`)
      .bind("2000-01-01T00:00:00.000Z", enzo.id)
      .run();
    await runInDurableObject(authObject(), (_instance, state) => {
      state.storage.sql.exec(
        'UPDATE "user" SET "passwordResetAt" = ? WHERE id = ?',
        resetAt,
        enzo.id,
      );
      // The update fired the journal trigger. Make its entry due before restarting.
      state.storage.sql.exec(
        `UPDATE "${USER_JOURNAL_TABLE}" SET at = ? WHERE user_id = ?`,
        Date.now() - COPY_GRACE_MS - 1,
        enzo.id,
      );
      // What the object's next start does with a journal row left behind.
      return state.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await journal()).toBe(1);
    await expect(
      runInDurableObject(authObject(), (_instance, state) => state.abort("restart Auth")),
    ).rejects.toThrow(/restart Auth/);
    const session = await call("/get-session", undefined, enzo.cookie, "GET");
    expect(await session.json()).toMatchObject({ user: { id: enzo.id } });
    // Startup can rearm the overdue journal before the test can fire the alarm itself.
    await vi.waitFor(async () => expect(await journal()).toBe(0), { timeout: 5000 });
    expect(await copied(enzo.id)).toMatchObject({ name: "Enzo", passwordResetAt: resetAt });
  });
});

describe("copyUser", () => {
  test("never puts an older copy over a newer one", async () => {
    const row = (name: string, updatedAt: Date) => ({
      id: `usr_copy${++people}`,
      name,
      email: address("Copy"),
      emailVerified: true,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt,
    });
    const newer = row("Newer", new Date("2026-02-02T00:00:00Z"));
    await copyUser(env.DB, newer);
    await copyUser(env.DB, {
      ...newer,
      name: "Older",
      updatedAt: new Date("2026-01-15T00:00:00Z"),
    });
    expect(await copied(newer.id)).toMatchObject({ name: "Newer", emailVerified: 1 });
  });
});

describe("sessions on the Ember engine", () => {
  test("the Worker's routes read the request's session on the object", async () => {
    const gil = await signUp("Gil");
    expect(await (await route("/workspaces", gil.cookie)).json()).toEqual({ workspaces: [] });
    // A workspace of Gil's in D1 (where workspaces stay), joined with D1's copy of Gil.
    const id = `ws_01M5W19VG0081040G2081040${String(people).padStart(2, "0")}`;
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `insert into organization (id, name, slug, "createdAt") values (?, 'Gil Ops', ?, ?)`,
      ).bind(id, `ws-${id}`, now),
      env.DB.prepare(
        `insert into member (id, "organizationId", "userId", role, "createdAt") values (?, ?, ?, 'owner', ?)`,
      ).bind(`mem_${id.slice(3)}`, id, gil.id, now),
    ]);
    expect(await (await route("/workspaces", gil.cookie)).json()).toEqual({
      workspaces: [{ id, name: "Gil Ops", role: "owner" }],
    });
    expect((await route("/workspaces")).status).toBe(401);
  });

  test("an Authorization header never replaces the session cookie (Ember's bearer plugin)", async () => {
    const hal = await signUp("Hal");
    const response = await route("/workspaces", hal.cookie, {
      Authorization: "Bearer brg_notasession",
    });
    expect(response.status).toBe(200);
  });

  test("findSession finds a session by id on either engine, and none once it ended", async () => {
    // On the object.
    const ivo = await signUp("Ivo");
    const onObject = (await (await call("/get-session", undefined, ivo.cookie, "GET")).json()) as {
      session: { id: string };
    };
    const found = await findSession(ember, onObject.session.id);
    expect(found?.userId).toBe(ivo.id);
    expect(found!.expiresAt).toBeGreaterThan(Date.now());
    expect((await call("/sign-out", {}, ivo.cookie)).status).toBe(200);
    expect(await findSession(ember, onObject.session.id)).toBeNull();

    // On D1.
    const email = address("Jade");
    const up = await exports.default.fetch(`${ORIGIN}/auth/sign-up/email`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "cf-connecting-ip": clientIp(),
      },
      body: JSON.stringify({ name: "Jade", email, password: PASSWORD }),
    });
    const { user } = (await up.json()) as { user: { id: string } };
    const cookie = await sessionCookie(email, PASSWORD);
    const onD1 = (await (
      await exports.default.fetch(`${ORIGIN}/auth/get-session`, { headers: { Cookie: cookie } })
    ).json()) as { session: { id: string } };
    expect((await findSession(env, onD1.session.id))?.userId).toBe(user.id);
    expect(await findSession(env, "ses_01M5W19VG0081040G2081040G2")).toBeNull();
  });
});

describe("workspaces on the Ember engine", () => {
  const create = (cookie: string, name: string) =>
    route("/workspaces", cookie, {}, { method: "POST", body: { name } });

  test("POST /workspaces makes the workspace in D1 with its owner, and provisions its shard", async () => {
    const kai = await signUp("Kai");
    const created = await create(kai.cookie, "  Kai Ops  ");
    expect(created.status).toBe(201);
    const { id, name } = (await created.json()) as { id: string; name: string };
    expect(id).toMatch(/^ws_/);
    expect(name).toBe("Kai Ops");
    expect(await (await route("/workspaces", kai.cookie)).json()).toEqual({
      workspaces: [{ id, name: "Kai Ops", role: "owner" }],
    });
    // The shard has it, in the owner's language (Kai signed up in pt-BR).
    await runInDurableObject(env.WORKSPACE.getByName(id), (_instance, state) => {
      const meta = state.storage.sql
        .exec<{ value: string }>("select value from shard_meta where key = 'workspace'")
        .one();
      expect(meta.value).toBe(id);
      const [event] = state.storage.sql
        .exec<{ event: string }>("select event from outbox")
        .toArray()
        .map((row) => JSON.parse(row.event) as { type: string; data: { locale: string } });
      expect(event).toMatchObject({ type: "workspace.created", data: { locale: "pt-BR" } });
    });
    expect((await create(kai.cookie, "\u202e")).status).toBe(400);
    expect(
      (await route("/workspaces", undefined, {}, { method: "POST", body: { name: "X" } })).status,
    ).toBe(401);
  });

  test(`no more than ${WORKSPACE_LIMIT} workspaces each, even created at once`, async () => {
    const lia = await signUp("Lia");
    const statuses = await Promise.all(
      Array.from({ length: WORKSPACE_LIMIT + 2 }, (_, i) => create(lia.cookie, `Team ${i}`)),
    ).then((responses) => responses.map((response) => response.status));
    expect(statuses.filter((status) => status === 201)).toHaveLength(WORKSPACE_LIMIT);
    expect(statuses.filter((status) => status === 403)).toHaveLength(2);
    const memberships = await env.DB.prepare(`select count(*) as n from member where "userId" = ?`)
      .bind(lia.id)
      .first<{ n: number }>();
    expect(memberships?.n).toBe(WORKSPACE_LIMIT);
  });

  test("concurrent retries on Ember Auth share one workspace and reservation", async () => {
    const max = await signUp("Max");
    const retry = () =>
      route(
        "/workspaces",
        max.cookie,
        { "Idempotency-Key": "once" },
        { method: "POST", body: { name: "Ops" } },
      );
    const responses = await Promise.all([retry(), retry(), retry()]);
    const ids = await Promise.all(
      responses.map(async (response) => {
        expect(response.status).toBe(201);
        return ((await response.json()) as { id: string }).id;
      }),
    );
    expect(new Set(ids).size).toBe(1);
    expect(
      await env.DB.prepare('select count(*) as n from member where "userId"=?')
        .bind(max.id)
        .first("n"),
    ).toBe(1);
  });
});

describe("QR sign-in on the Ember engine", () => {
  const phoneUA = { "User-Agent": "Brigade/1.0 (iPhone)" };

  async function approved(owner: { cookie: string }) {
    const created = await route("/app-sign-in", owner.cookie, {}, { method: "POST" });
    expect(created.status).toBe(201);
    const { id, code } = (await created.json()) as { id: string; code: string };
    const claim = await route("/app-sign-in/claim", undefined, phoneUA, {
      method: "POST",
      body: { code, deviceName: "Nia's iPhone" },
    });
    expect(claim.status).toBe(201);
    const phone = (await claim.json()) as { claimId: string; secret: string; number: string };
    const approval = await route(
      `/app-sign-in/${id}/approve`,
      owner.cookie,
      {},
      {
        method: "POST",
        body: { number: phone.number },
      },
    );
    expect(approval.status).toBe(200);
    return phone;
  }

  const poll = (phone: { claimId: string; secret: string }) =>
    route(`/app-sign-in/claim/${phone.claimId}`, undefined, {
      ...phoneUA,
      Authorization: `Bearer ${phone.secret}`,
    });

  test("the phone gets a session made on the object, with the project's cookie", async () => {
    const nia = await signUp("Nia");
    const answer = (await (await poll(await approved(nia))).json()) as {
      status: string;
      session: { cookie: string };
      user: { id: string };
    };
    expect(answer).toMatchObject({ status: "approved", user: { id: nia.id } });
    const cookie = answer.session.cookie.split(";")[0]!;
    expect(cookie).toMatch(new RegExp(`^${EMBER_AUTH_PROJECT}\\.session_token=`));
    const session = (await (await call("/get-session", undefined, cookie, "GET")).json()) as {
      user: { id: string };
      session: { deviceName: string; signInMethod: string };
    };
    expect(session.user.id).toBe(nia.id);
    expect(session.session).toMatchObject({ deviceName: "Nia's iPhone", signInMethod: "qr" });
  });

  test("a cookie that fails to sign leaves no session on the object, and the next poll gets one", async () => {
    const pia = await signUp("Pia");
    const phone = await approved(pia);
    const qrSessions = async () =>
      (
        (await (await call("/list-sessions", undefined, pia.cookie, "GET")).json()) as {
          signInMethod?: string;
        }[]
      ).filter((one) => one.signInMethod === "qr").length;
    // Signing the cookie (HMAC) fails once, after the session was made on the object.
    vi.spyOn(crypto.subtle, "sign").mockRejectedValueOnce(new Error("signing failed"));
    expect((await poll(phone)).status).toBe(503);
    expect(await qrSessions()).toBe(0);
    expect(await (await poll(phone)).json()).toMatchObject({ status: "approved" });
    expect(await qrSessions()).toBe(1);
  });

  test("a dashboard signed out before the pickup leaves the phone without a session", async () => {
    const oto = await signUp("Oto");
    const phone = await approved(oto);
    expect((await call("/sign-out", {}, oto.cookie)).status).toBe(200);
    expect(await (await poll(phone)).json()).toMatchObject({
      status: "expired",
      reason: "signed_out",
    });
  });
});

describe("the cutover's import (RFC 0017 step 4)", () => {
  const TOKEN = "import-token";
  const importRoute = (after = "") =>
    serveMigration(
      new Request(`${ORIGIN}/admin/ember/auth/import${after ? `?after=${after}` : ""}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}` },
      }),
      { ...env, MIGRATION_TOKEN: TOKEN },
      "/admin/ember/auth/import",
    );

  /** A request to `/auth` on D1's engine, as before the cutover. */
  async function onD1(path: string, body: unknown) {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request(`${ORIGIN}/auth${path}`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "cf-connecting-ip": clientIp(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return response;
  }

  test("someone who signed up on D1 signs in on the object with the password they had; a second run copies nothing again", async () => {
    const email = address("Dora");
    const up = await onD1("/sign-up/email", {
      name: "Dora",
      email,
      password: PASSWORD,
      locale: "pt-BR",
    });
    expect(up.status).toBe(200);
    const { user } = (await up.json()) as { user: { id: string } };
    // Not on the object yet: nobody signs in there before the import.
    expect((await call("/sign-in/email", { email, password: PASSWORD })).status).toBe(401);

    const first = await importRoute();
    expect(first.status).toBe(200);
    const done = (await first.json()) as {
      ok: boolean;
      users: number;
      accounts: number;
      next: string | null;
    };
    expect(done).toMatchObject({ ok: true, next: null });
    expect(done.users).toBeGreaterThanOrEqual(1);
    expect(done.accounts).toBeGreaterThanOrEqual(1);

    const signedIn = await call("/sign-in/email", { email, password: PASSWORD });
    expect(signedIn.status).toBe(200);
    expect(cookieOf(signedIn)).toContain(`${EMBER_AUTH_PROJECT}.session_token=`);
    const session = (await (
      await call("/get-session", undefined, cookieOf(signedIn), "GET")
    ).json()) as {
      user: { id: string; locale: string };
    };
    // The same user: its id (every membership in D1 names it) and its language.
    expect(session.user).toMatchObject({ id: user.id, locale: "pt-BR" });
    expect((await call("/sign-in/email", { email, password: "not the password" })).status).toBe(
      401,
    );
    // An import leaves no profile journal behind: the copy in D1 is the row it came from.
    expect(await journal()).toBe(0);

    const again = (await (await importRoute()).json()) as {
      ok: boolean;
      users: number;
      skipped: number;
    };
    expect(again).toMatchObject({ ok: true, users: 0 });
    expect(again.skipped).toBeGreaterThanOrEqual(1);
  });

  test("a conflicting user id refuses the whole import page and leaves its cursor in place", async () => {
    const { id } = await signUp("Eva");
    await env.DB.prepare('update "user" set email = ? where id = ?')
      .bind(address("Other"), id)
      .run();
    const email = address("Leo");
    expect((await onD1("/sign-up/email", { name: "Leo", email, password: PASSWORD })).status).toBe(
      200,
    );

    const refused = await importRoute();
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      ok: false,
      error: expect.stringContaining(id),
      users: 0,
      accounts: 0,
      next: "",
    });
    expect((await call("/sign-in/email", { email, password: PASSWORD })).status).toBe(401);
  });

  test("without the operator's token the route is not there", async () => {
    const response = await serveMigration(
      new Request(`${ORIGIN}/admin/ember/auth/import`, { method: "POST" }),
      { ...env, MIGRATION_TOKEN: TOKEN },
      "/admin/ember/auth/import",
    );
    expect(response.status).toBe(404);
  });
});
