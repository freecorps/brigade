import { resolveLocale } from "@freecorps/brigade-i18n";
import { page_test_body, page_test_title } from "@freecorps/brigade-i18n/messages";
import { isId, isRole } from "@freecorps/brigade-schema";
import { countRequest, type Auth } from "./auth.ts";
import { workspaceEngine } from "./ember.ts";
import { emberMutation } from "./ember-workspace.ts";
import { json, readJson } from "./member-route.ts";
import { readRole } from "./members.ts";
import { testPush, type Fetch } from "./notify.ts";
import type { PageTarget } from "./paging.ts";
import { ORGANIZATION_ID } from "./workspace.ts";

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Only the encrypted push carries the proof. Replays cannot move the first receipt time. */
export async function testReceipt(db: D1Database, token: string) {
  const now = Date.now();
  await db
    .prepare("UPDATE page_test SET received = ? WHERE id = ? AND received IS NULL AND expires > ?")
    .bind(now, await digest(token), now)
    .run();
  return json({ ok: true }, 200);
}

/** A short-lived diagnostic, separate from the incident planner, timeline and escalation jobs. */
export async function pageTest(request: Request, env: Env, auth: () => Auth, send: Fetch = fetch) {
  if (request.method !== "POST")
    return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== new URL(request.url).origin)
    return json({ error: "forbidden_origin" }, 403);
  const body = await readJson(request);
  if (!body || typeof body !== "object") return json({ error: "invalid_args" }, 400);
  const { workspaceId, id, check, locale } = body as Record<string, unknown>;
  if (
    typeof workspaceId !== "string" ||
    !ORGANIZATION_ID.test(workspaceId) ||
    !isId("dev", id) ||
    (check !== undefined && (typeof check !== "string" || !/^[a-f0-9]{64}$/.test(check)))
  ) {
    return json({ error: "invalid_args" }, 400);
  }
  const login = await auth().api.getSession({ headers: request.headers });
  if (!login) return json({ error: "unauthenticated" }, 401);
  const user = login.user.id;
  const session = login.session.id;
  const now = Date.now();
  const limit = check ? 60 : 3;
  if (
    (await countRequest(env.DB, `page-test:${check ? "read" : "send"}:${user}`, 60, now)) > limit
  ) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
  }
  if (!isRole(await readRole(env.DB, workspaceId, user))) return json({ error: "forbidden" }, 403);
  const scope = await digest(JSON.stringify([workspaceId, user, session, id]));
  if (check) {
    const row = await env.DB.prepare(
      "SELECT received FROM page_test WHERE id = ? AND scope = ? AND expires > ?",
    )
      .bind(check, scope, now)
      .first<{ received: number | null }>();
    return json({ received: row?.received ?? null }, 200, { "Cache-Control": "no-store" });
  }
  const target =
    env.SHARD && (await workspaceEngine(env.DB, workspaceId)) === "ember"
      ? await emberMutation<PageTarget | null>(env, workspaceId, "devices:testTarget", {
          workspaceId,
          user,
          session,
          id,
        })
      : await env.WORKSPACE.getByName(workspaceId).testTarget(workspaceId, user, session, id);
  if (!target) return json({ error: "unregistered" }, 404);
  const token =
    "test." +
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  const key = await digest(token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM page_test WHERE expires <= ?").bind(now),
    env.DB.prepare("INSERT INTO page_test (id, scope, expires) VALUES (?, ?, ?)").bind(
      key,
      scope,
      now + 120_000,
    ),
  ]);
  const options = { locale: resolveLocale(typeof locale === "string" ? locale : undefined) };
  const result = await testPush(
    env,
    send,
    workspaceId,
    { ...target, receipt: token },
    {
      title: page_test_title({}, options),
      body: page_test_body({}, options),
    },
  );
  if (!result.ok && result.reason === "not_configured")
    return json({ error: "not_configured" }, 503);
  // A timeout can hide acceptance. A receipt still proves that the phone opened this test.
  return json({ check: key, accepted: result.ok }, 200, { "Cache-Control": "no-store" });
}
