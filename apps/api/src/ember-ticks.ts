// The Worker's side of the lost-tick sweep (#192, ember/ticks.ts `sweep`): from the Cron Trigger, every
// `TICK_SWEEP_EVERY_MINUTES`, the next group of Ember workspaces reschedules abandoned ticks.
// Never in the heartbeat's way: every failure is logged and the next run tries again.

import { within } from "./deadline.ts";
import { emberMutation } from "./ember-workspace.ts";

/** How often the sweep runs (minutes past the hour divisible by it). */
export const TICK_SWEEP_EVERY_MINUTES = 5;
/** Workspaces swept per run; the rest wait for the next. */
export const TICK_SWEEP_WORKSPACES = 1000;
/** Shards asked at once. */
const TICK_SWEEP_PARALLEL = 20;
/** The most one shard is waited for. */
const TICK_SWEEP_CALL_MS = 5 * 1000;

const log = (message: string, fields: Record<string, unknown>) =>
  console.error(JSON.stringify({ message, ...fields }));

/** Time since the last completed attempt, including failures. Never visited or unknown is null. */
export async function tickSweepAge(db: D1Database, id: string) {
  const row = await within(
    db
      .prepare('select "tickAttemptAt" from workspace_engine where "workspaceId" = ?')
      .bind(id)
      .first<{ tickAttemptAt: number | null }>(),
    1000,
    "tick sweep age",
  ).catch(() => null);
  return row?.tickAttemptAt == null ? null : Math.max(0, Date.now() - row.tickAttemptAt);
}

async function visit(env: Pick<Env, "SHARD">, workspaceId: string) {
  try {
    await within(
      emberMutation(env, workspaceId, "ticks:sweep", {}),
      TICK_SWEEP_CALL_MS,
      "tick sweep",
    );
  } catch (error) {
    log("sweeping a shard's lost ticks failed", { workspace: workspaceId, error: String(error) });
  }
}

/** Checkpoint only attempted groups. Repeating an interrupted group is safe (ticks:sweep is idempotent). */
export async function sweepEmberTicks(env: Pick<Env, "DB" | "SHARD">): Promise<void> {
  const db = env.DB;
  try {
    const state = await db
      .prepare(
        `select revision, cursor, coalesce(ceiling, (select max("workspaceId") from workspace_engine where engine='ember')) as ceiling
       from tick_sweep where id = 1`,
      )
      .first<{ revision: number; cursor: string; ceiling: string | null }>();
    if (!state?.ceiling) return;
    const { results } = await db
      .prepare(
        `select "workspaceId" as id from workspace_engine
       where engine='ember' and "workspaceId" > ? and "workspaceId" <= ?
       order by "workspaceId" limit ?`,
      )
      .bind(state.cursor, state.ceiling, TICK_SWEEP_WORKSPACES + 1)
      .all<{ id: string }>();
    const ids = results.slice(0, TICK_SWEEP_WORKSPACES).map((row) => row.id);
    // The last remaining workspace may have been deleted or moved off Ember.
    if (!ids.length) {
      await db
        .prepare(
          "update tick_sweep set cursor='', ceiling=null, revision=revision+1 where revision=?",
        )
        .bind(state.revision)
        .run();
      return;
    }
    for (let i = 0; i < ids.length; i += TICK_SWEEP_PARALLEL) {
      const group = ids.slice(i, i + TICK_SWEEP_PARALLEL);
      await Promise.all(group.map((id) => visit(env, id)));
      const wrap = i + group.length === results.length;
      const now = Date.now();
      const [, checkpoint] = await db.batch([
        db
          .prepare(`update workspace_engine set "tickAttemptAt" = ?
          where "workspaceId" in (select value from json_each(?)) and engine='ember'
          and ("tickAttemptAt" is null or "tickAttemptAt" < ?)`)
          .bind(now, JSON.stringify(group), now),
        db
          .prepare(
            "update tick_sweep set cursor=?, ceiling=?, revision=revision+1 where revision=?",
          )
          .bind(wrap ? "" : group.at(-1)!, wrap ? null : state.ceiling, state.revision),
      ]);
      // An overlapping sweep already advanced the cursor.
      if (!checkpoint?.meta.changes) return;
      state.revision++;
    }
  } catch (error) {
    log("checkpointing the tick sweep failed", { error: String(error) });
  }
}
