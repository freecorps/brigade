import type { Auth } from "./auth.ts";
import { within } from "./deadline.ts";
import { workspaceEngine } from "./ember.ts";
import { tickSweepAge } from "./ember-ticks.ts";
import { emberMutation } from "./ember-workspace.ts";
import { json } from "./member-route.ts";
import { readRole } from "./members.ts";
import { DRAIN_RETRY_MAX_MS } from "./outbox.ts";
import { ORGANIZATION_ID } from "./workspace.ts";

export type DrainSample = {
  oldestAt: number | null;
  lastSentAt: number | null;
  overdue: string[];
};

/** A healthy but busy drain can have old events. Only warn after two full backoffs without progress. */
export function drainHealth(sample: DrainSample, now: number) {
  const { oldestAt, lastSentAt, overdue } = sample;
  const idle = oldestAt === null;
  const stalled =
    !idle && now - Math.max(oldestAt, lastSentAt ?? oldestAt) >= 2 * DRAIN_RETRY_MAX_MS;
  return {
    status: stalled || overdue.length ? "degraded" : "ok",
    outbox: idle ? "empty" : stalled ? "stalled" : "pending",
    oldestAgeMs: idle ? null : Math.max(0, now - oldestAt),
    lastSentAt,
    overdue,
  };
}

/** One explicit administrator request wakes at most one shard. Keep the watchdog independent. */
export async function workspaceHealth(request: Request, env: Env, auth: () => Auth) {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  const id = new URL(request.url).searchParams.get("workspaceId");
  if (!id || !ORGANIZATION_ID.test(id))
    return json({ error: "invalid_workspace_id" }, 400, headers);
  try {
    const session = await auth().api.getSession({ headers: request.headers });
    if (!session) return json({ error: "unauthenticated" }, 401, headers);
    const role = await readRole(env.DB, id, session.user.id);
    if (role !== "owner" && role !== "admin") return json({ error: "forbidden" }, 403, headers);
    const engine = await workspaceEngine(env.DB, id);
    const sample = await within(
      engine === "ember"
        ? emberMutation<DrainSample>(env, id, "events:health", {})
        : env.WORKSPACE.getByName(id).drainSample(id),
      3000,
      "workspace health",
    );
    if (sample) {
      const tickSweepAgeMs = engine === "ember" ? await tickSweepAge(env.DB, id) : undefined;
      return json({ engine, ...drainHealth(sample, Date.now()), tickSweepAgeMs }, 200, headers);
    }
  } catch {
    // A failed observation is unknown and cannot change the watchdog's verdict.
  }
  return json({ status: "unknown" }, 503, headers);
}
