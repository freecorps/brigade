// The shard's upkeep ticks (`paging:tick` and `paging:remind`, ember/paging.ts, and `local:send`, ember/local.ts): what
// `WorkspaceDO`'s alarm does, as scheduler jobs at the earliest each needs one. `ember_ticks` holds the time of each one's
// current tick, so the many calls that each want one leave a single job (`tickAt`), and a job that is not the current
// one does nothing (`takeTick`). A module of its own, so `run()` (ember/workspace.ts) can arm it after a mutation
// that moved a timer, without importing the paging functions.

import { internalMutationGeneric, type MutationCtx } from "@freecorps/ember-server";
import {
  nextMaintenanceAt,
  timerPage,
  type BrigadeTables,
  type Store,
} from "@freecorps/brigade-schema";
import type { BrigadeEvent } from "../src/outbox.ts";
import { indexedTables, project, unindexed } from "./indexes.ts";
import { PAGE_QUEUE_GRACE_MS } from "../src/paging.ts";

export const TICK = "paging:tick";

/**
 * The least wait between one tick and the next it schedules: work still due right after a tick (a release that threw,
 * which `releaseAt` reports due at once, or more phones than one batch) waits this long, so a failing release never
 * spins the shard's alarm.
 */
export const TICK_RETRY_MS = 5 * 1000;

/** How long an overdue tick is waited for before another is scheduled in its place. */
export const TICK_LEASE_MS = 60 * 1000;

/**
 * How far ahead of the clock a tick's row may be for the job reading it to still be its own: the clock may step back a
 * little between the scheduler starting a job at its time and the job reading the clock.
 */
export const TICK_SKEW_MS = 1000;

/** The soonest a tick may be scheduled from inside the mutation `ctx` (`holdTicks`). */
const floors = new WeakMap<MutationCtx, number>();

/**
 * Inside the tick itself: whatever this mutation schedules (the pager's wakes, a mutation's timers, the next tick)
 * goes `TICK_RETRY_MS` out at the soonest, so work still due right after a tick never spins the alarm.
 */
export function holdTicks(ctx: MutationCtx): number {
  const floor = ctx.now + TICK_RETRY_MS;
  floors.set(ctx, floor);
  return floor;
}

/**
 * The ticks, each its own job and transaction: `paging` (escalation levels, replays, held pushes) and `reminders`
 * (follow-up reminders), apart so a large follow-up history never weighs on a page's transaction (Ember's per-
 * transaction read limit), and a reminder that fails never rolls back a level that fired.
 */
export const JOBS = {
  paging: TICK,
  reminders: "paging:remind",
  local: "local:send",
  reroute: "alerts:reroute",
  monitors: "monitors:tick",
  status: "status:push",
  maintenance: "status:maintenance",
  domain: "status:domainCheck",
  webhooks: "integrations:webhookRedrive",
  slack: "integrations:slackArchive",
} as const;
export type TickKey = keyof typeof JOBS;

/** Whether this shard was turned back to its `WorkspaceDO` (`migration:disarm`): it then schedules no upkeep. */
export function retired(ctx: MutationCtx): boolean {
  return (ctx.sql.exec("select 1 from shard_meta where key = 'retired'") as unknown[]).length > 0;
}

/**
 * Schedules tick `key` at `at` unless one is already due by then: `ember_ticks` holds the time of the current one, the
 * earliest anybody still needs, so the many calls that each want one leave a single job. An earlier time replaces the
 * pending tick.
 */
export function tickAt(ctx: MutationCtx, at: number, key: TickKey = "paging"): void {
  if (retired(ctx)) return;
  at = Math.max(at, floors.get(ctx) ?? 0);
  const [row] = ctx.sql.exec("select at from ember_ticks where key = ?", key) as { at: number }[];
  // An overdue tick is still queued (the scheduler runs late, never skips): keep it. One overdue past the lease is
  // taken for lost (its run threw) and replaced at once, since its work is due already.
  if (row && row.at < ctx.now - TICK_LEASE_MS) at = ctx.now;
  const when = Math.max(ctx.now, at);
  if (row && row.at <= when && row.at >= ctx.now - TICK_LEASE_MS) return;
  ctx.sql.exec(
    "insert into ember_ticks (key, at) values (?, ?) on conflict (key) do update set at = excluded.at",
    key,
    when,
  );
  ctx.scheduler.runAt(when, JOBS[key], {});
  if (row && row.at > when) cancelAfter(ctx, when, key);
}

/**
 * Cancels the pending jobs of tick `key` scheduled later than `when`, which a tick at `when` has just replaced, in the
 * same transaction. Never one that is due, running or being retried: a job keeps the time it was scheduled for, which
 * is then past. Only tidying, since a job left behind finds it is not the current one (`takeTick`): one scheduled by
 * another mutation of the same batch is not listed yet, and a failure here is logged and never fails the mutation (a
 * page, an escalation).
 */
function cancelAfter(ctx: MutationCtx, when: number, key: TickKey): void {
  try {
    for (const job of ctx.scheduler.list({ state: "pending" })) {
      if (job.name === JOBS[key] && job.scheduledTime > when) ctx.scheduler.cancel(job.id);
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "cancelling a replaced tick failed",
        tick: key,
        error: String(error),
      }),
    );
  }
}

/**
 * Whether the tick `key` running now is the current one, taking its row if so: the tick then does its work and
 * schedules the next. One that is not (its row is gone, or not due yet: another job is scheduled for then) must do
 * nothing and schedule nothing, or each would keep a chain of its own going for good. That is also how the extra
 * chains older versions left behind end.
 *
 * The row goes in the tick's own transaction: one that throws leaves it due, so its retry is still the current tick,
 * and one whose job is lost leaves it overdue, for the next `tickAt` or `sweep` to schedule again. False too on a
 * shard turned back to its `WorkspaceDO` (`retired`), which keeps no upkeep.
 *
 * A job that finds the row less than `TICK_SKEW_MS` ahead may be the current one, early by the clock: it asks for
 * another run at the row's time, or only `sweep` would bring the tick back, minutes late. One job in, one job out, and
 * whichever runs second then finds the row gone or moved on: it never becomes a chain.
 */
export function takeTick(ctx: MutationCtx, key: TickKey): boolean {
  // The key always as a parameter: `ctx.sql` refuses a schema table's name (`monitors`, `slack`, `webhooks`) quoted in
  // a statement.
  const [row] = ctx.sql.exec("select at from ember_ticks where key = ?", key) as { at: number }[];
  if (!row) return false;
  if (row.at > ctx.now) {
    if (row.at - ctx.now < TICK_SKEW_MS) ctx.scheduler.runAt(row.at, JOBS[key], {});
    return false;
  }
  ctx.sql.exec("delete from ember_ticks where key = ?", key);
  return !retired(ctx);
}

/**
 * After a mutation that wrote `tables`, as the DO's `onCommit` arms its alarm: the paging tick at the next escalation
 * level, and the reminders tick at once when a reminder may have moved (it reads the follow-ups in its own
 * transaction, never in this one). Nothing for a mutation that wrote neither (a page, an acknowledgement).
 */
export function armUpkeep(
  ctx: MutationCtx,
  store: Store<BrigadeTables>,
  tables: ReadonlySet<string>,
  name?: unknown,
): void {
  if (tables.has("escalation_timers")) {
    if (unindexed(ctx.db, 1, "escalation_timers").length) {
      tickAt(ctx, ctx.now);
    } else {
      const due = timerPage(store, 1).map((timer) => timer.at);
      if (due.length > 0) tickAt(ctx, Math.min(...due));
    }
  }
  // A follow-up or a member's email choices can make a reminder due. A member change only moves one already planned
  // (a reminders tick is pending): with none, nobody owns a follow-up due, and every member sync stays free.
  const planned = () =>
    (ctx.sql.exec("select 1 from ember_ticks where key = 'reminders'") as unknown[]).length > 0;
  if (
    tables.has("follow_ups") ||
    tables.has("member_settings") ||
    (tables.has("members") && planned())
  ) {
    tickAt(ctx, ctx.now, "reminders");
  }
  // The routes changed: what they kept quiet is routed again now (RFC 0005 "Alert sources"), as the DO's
  // `rerouteAlerts` does, in its own transaction (ember/alerts.ts).
  if (tables.has("alert_routes")) tickAt(ctx, ctx.now, "reroute");
  // A monitor changed: the tick pushes it to its probes (and watches its heartbeats) right away, as the DO's alarm.
  // Not for the monitors' own verdicts (`monitor.report`, `monitor.evaluate`), which run on every probe report.
  if (tables.has("monitors") && name !== "monitor.report" && name !== "monitor.evaluate") {
    tickAt(ctx, ctx.now, "monitors");
  }
  // The page's domain added, checked or removed: its next check is looked at (ember/status.ts `domainDue`).
  if (tables.has("status_domain")) tickAt(ctx, ctx.now, "domain");
  // A maintenance window scheduled, changed or moved on: the tick for the next start or end (ember/status.ts).
  if (tables.has("status_maintenance")) {
    const next = nextMaintenanceAt(store.scan("status_maintenance"));
    if (next !== null) tickAt(ctx, next, "maintenance");
  }
}

/**
 * The pages a mutation just wrote (`Pager.expect`, the DO's `outboxed`): each is expected back from the Queue within
 * `PAGE_QUEUE_GRACE_MS`, or the shard sends it itself (`local:send`, ember/local.ts), armed here for then.
 */
export function expectPages(ctx: MutationCtx, pages: readonly BrigadeEvent[]): void {
  if (pages.length === 0) return;
  const due = ctx.now + PAGE_QUEUE_GRACE_MS;
  let watched = false;
  for (const page of pages) {
    // Never in the commit's way: a row that cannot be written leaves the page to the Queue alone, as on the DO.
    try {
      ctx.sql.exec(
        "insert into page_pending (event_id, event, due) values (?, ?, ?) on conflict do nothing",
        page.id,
        JSON.stringify(page),
        due,
      );
      watched = true;
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "watching a page for the queue failed",
          event: page.id,
          error: String(error),
        }),
      );
    }
  }
  // Arming is never in the commit's way either: a page left unarmed is the Queue's alone, as on the DO.
  try {
    if (watched) tickAt(ctx, due, "local");
  } catch (error) {
    console.error(
      JSON.stringify({ message: "arming the page watch failed", error: String(error) }),
    );
  }
}

/**
 * The shard's ticks that were lost (#192): a tick's row is deleted in the tick's own transaction, so one still here
 * past `TICK_LEASE_MS` is a job the scheduler gave up on (it failed `maxAttempts` times, storage failing for minutes)
 * or never ran. Each is scheduled again now. Run by the Worker's Cron Trigger for every workspace on Ember
 * (src/ember-ticks.ts), so the shard recovers without waiting for new activity, as `WorkspaceDO`'s alarm does (its
 * fallback is set before its work). Answers the ticks scheduled again.
 */
export const sweep = internalMutationGeneric({
  args: {},
  handler: (ctx): string[] => {
    const c = ctx as MutationCtx;
    const lost = c.sql.exec(
      "select key from ember_ticks where at < ? order by key",
      c.now - TICK_LEASE_MS,
    ) as { key: string }[];
    const again: string[] = [];
    for (const { key } of lost) {
      if (!Object.hasOwn(JOBS, key)) continue;
      tickAt(c, c.now, key as TickKey);
      again.push(key);
    }
    if (again.length > 0) {
      console.error(JSON.stringify({ message: "lost ticks scheduled again", ticks: again }));
    }
    if (indexedTables.some((table) => unindexed(c.db, 1, table).length))
      c.scheduler.runAt(c.now, "ticks:backfill", {});
    return again;
  },
});

const INDEX_BATCH = 100;

export function indexBatch(c: MutationCtx, table: (typeof indexedTables)[number]) {
  const rows = unindexed(c.db, INDEX_BATCH, table);
  for (const row of rows) c.db.patch(row._id as never, project(table, row.data));
  return { count: rows.length, more: rows.length === INDEX_BATCH };
}

/** Rebuild only the derived index keys in a separate transaction, one page at a time. */
export const backfill = internalMutationGeneric({
  args: {},
  handler(ctx) {
    const c = ctx as MutationCtx;
    const table = indexedTables.find((name) => unindexed(c.db, 1, name).length);
    if (!table) return 0;
    const { count, more } = indexBatch(c, table);
    if (more || indexedTables.some((name) => name !== table && unindexed(c.db, 1, name).length))
      c.scheduler.runAt(c.now + 1000, "ticks:backfill", {});
    return count;
  },
});
