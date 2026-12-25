// Delivering a workspace's events from its Ember shard (RFC 0005 "Delivery", RFC 0016 "The workspace shard"): what
// `OutboxDrain` does for `WorkspaceDO`. Every mutation writes its `BrigadeEvent` envelopes to `events` in its own
// transaction (ember/workspace.ts `run`), each with the next `seq`; `scheduleDrain` then makes sure one `drain` job is
// on its way. The drain sends the oldest rows to the same `brigade-events` Queue, in `seq` order, one batch at a time,
// and deletes a batch only once the send resolved: at-least-once, consumers de-duplicate by `event.id`.
//
// One drain at a time: `event_drain` holds when the pending one was scheduled. A mutation schedules another only when
// none is pending, or the pending one is older than `DRAIN_LEASE_MS` (its action died or ran out of retries), so a
// stuck drain is replaced by the next event. A drain that leaves rows behind schedules the next one itself.

import {
  internalActionGeneric,
  internalMutationGeneric,
  internalQueryGeneric,
  makeFunctionReference,
  v,
  type MutationCtx,
  type QueryCtx,
} from "@freecorps/ember-server";
import {
  DRAIN_BATCH,
  DRAIN_BATCH_BYTES,
  DRAIN_BATCHES_PER_RUN,
  DRAIN_RETRY_FIRST_MS,
  DRAIN_RETRY_MAX_MS,
  DRAIN_SEND_TIMEOUT_MS,
  MAX_EVENT_BYTES,
  type BrigadeEvent,
} from "../src/outbox.ts";
import { TICK_LEASE_MS } from "./ticks.ts";
import { within } from "../src/deadline.ts";

/**
 * How long a scheduled drain may stay unfinished before the next event schedules another: twice the longest backoff
 * of a failing drain (`DRAIN_RETRY_MAX_MS`), so a drain waiting out its backoff is never taken for a dead one.
 */
export const DRAIN_LEASE_MS = 2 * DRAIN_RETRY_MAX_MS;

const PENDING = makeFunctionReference<"query">("events:pending");
const SENT = makeFunctionReference<"mutation">("events:sent");
const DRAIN = "events:drain";

type EventDoc = { _id: string; id: string; seq: number; type: string; at: number; event: string };
type DrainDoc = { _id: string; key: string; scheduledAt: number };
/** What `pending` answers: the batch's last `seq`, its envelopes, and the ids of rows dropped from it. */
type Batch = { lastSeq: number; bodies: BrigadeEvent[]; dropped: string[] };

type Db = {
  query(table: string): {
    withIndex(
      index: string,
      range?: (q: {
        eq(f: string, v: unknown): unknown;
        lte(f: string, v: unknown): unknown;
      }) => unknown,
    ): { order(o: "asc" | "desc"): { first(): unknown; take(n: number): unknown[] } } & {
      first(): unknown;
      take(n: number): unknown[];
      collect(): unknown[];
    };
  };
  insert(table: string, value: object): string;
  patch(id: string, value: object): void;
  delete(id: string): void;
};

/** Read one indexed event and the small per-area schedule ledger, independent of backlog length. */
export const health = internalMutationGeneric({
  args: {},
  handler: (ctx) => {
    const c = ctx as MutationCtx;
    const db = c.db as unknown as Db;
    const first = db.query("events").withIndex("by_seq").first() as EventDoc | null;
    const [last] = c.sql.exec("select value from shard_meta where key = 'last_sent'") as {
      value: number;
    }[];
    const tasks = c.sql.exec(
      "select key from ember_ticks where at < ? order by key",
      c.now - TICK_LEASE_MS,
    ) as { key: string }[];
    return {
      oldestAt: first?.at ?? null,
      lastSentAt: last?.value ?? null,
      overdue: tasks.map((row) => row.key),
    };
  },
});

/** The `seq` the next event of this shard takes: one past the newest row's (the drain deletes from the oldest). */
export function nextSeq(db: unknown, last: { seq?: number }): number {
  if (last.seq === undefined) {
    const newest = (db as Db)
      .query("events")
      .withIndex("by_seq")
      .order("desc")
      .first() as EventDoc | null;
    last.seq = newest?.seq ?? 0;
  }
  last.seq += 1;
  return last.seq;
}

/** After a mutation wrote events: schedules `drain` unless one is pending and fresh. */
export function scheduleDrain(ctx: MutationCtx): void {
  const db = ctx.db as unknown as Db;
  const state = db
    .query("event_drain")
    .withIndex("by_key", (q) => q.eq("key", "drain") as never)
    .first() as DrainDoc | null;
  if (state && state.scheduledAt > ctx.now - DRAIN_LEASE_MS) return;
  if (state) db.patch(state._id, { scheduledAt: ctx.now });
  else db.insert("event_drain", { key: "drain", scheduledAt: ctx.now });
  ctx.scheduler.runAfter(0, DRAIN, {});
}

/**
 * The next batch, oldest first, bounded by count and bytes. An event too large for the Queue, or not JSON, is left
 * out of the batch (`body: null`) and deleted with it, logged: it would otherwise block the shard's events for good.
 */
export const pending = internalQueryGeneric({
  args: {},
  handler: (ctx): Batch | null => {
    const rows = ((ctx as QueryCtx).db as unknown as Db)
      .query("events")
      .withIndex("by_seq")
      .order("asc")
      .take(DRAIN_BATCH) as EventDoc[];
    if (rows.length === 0) return null;
    const bodies: BrigadeEvent[] = [];
    const dropped: string[] = [];
    let bytes = 0;
    let lastSeq = 0;
    for (const row of rows) {
      const size = new TextEncoder().encode(row.event).length;
      let body: BrigadeEvent | undefined;
      if (size <= MAX_EVENT_BYTES) {
        try {
          body = JSON.parse(row.event) as BrigadeEvent;
        } catch {
          body = undefined;
        }
      }
      if (body === undefined) {
        dropped.push(row.id);
        lastSeq = row.seq;
        continue;
      }
      if (bodies.length > 0 && bytes + size > DRAIN_BATCH_BYTES) break;
      bytes += size;
      bodies.push(body);
      lastSeq = row.seq;
    }
    return { lastSeq, bodies, dropped };
  },
});

/**
 * A batch went: deletes the rows up to `lastSeq`. With rows left (`more`), schedules the next drain; with none,
 * clears the pending mark, so the next event schedules one. Answers whether rows are left.
 */
export const sent = internalMutationGeneric({
  args: { lastSeq: v.number(), more: v.boolean(), delivered: v.optional(v.boolean()) },
  handler: (
    ctx,
    { lastSeq, more, delivered }: { lastSeq: number; more: boolean; delivered?: boolean },
  ): boolean => {
    const c = ctx as MutationCtx;
    const db = c.db as unknown as Db;
    for (const row of db
      .query("events")
      .withIndex("by_seq", (q) => q.lte("seq", lastSeq) as never)
      .collect() as EventDoc[]) {
      db.delete(row._id);
    }
    if (delivered) {
      try {
        c.sql.exec(
          "insert into shard_meta (key, value) values ('last_sent', ?) on conflict (key) do update set value = excluded.value",
          c.now,
        );
      } catch {
        console.error("outbox progress timestamp unavailable");
      }
    }
    const left = db.query("events").withIndex("by_seq").first() !== null;
    const state = db
      .query("event_drain")
      .withIndex("by_key", (q) => q.eq("key", "drain") as never)
      .first() as DrainDoc | null;
    if (left && more) {
      // The caller keeps draining in this run: the mark stays, fresh.
      if (state) db.patch(state._id, { scheduledAt: c.now });
      return true;
    }
    if (left) {
      if (state) db.patch(state._id, { scheduledAt: c.now });
      else db.insert("event_drain", { key: "drain", scheduledAt: c.now });
      c.scheduler.runAfter(0, DRAIN, {});
      return true;
    }
    if (state) db.delete(state._id);
    return false;
  },
});

/**
 * Sends up to `DRAIN_BATCHES_PER_RUN` batches to `EVENTS`. A failed send (the Queue's error, or no answer within
 * `DRAIN_SEND_TIMEOUT_MS`) never ends delivery: the drain keeps its mark fresh and schedules itself again with
 * exponential backoff, `DRAIN_RETRY_FIRST_MS` up to `DRAIN_RETRY_MAX_MS`, as `OutboxDrain` backs off on the DO.
 */
export const drain = internalActionGeneric({
  // Upkeep: a run that succeeded keeps no `_jobs` row (Ember keeps one 7 days); a failed run is kept.
  retainMs: 0,
  args: { attempt: v.optional(v.number()) },
  handler: async (ctx, { attempt = 0 }: { attempt?: number }): Promise<number> => {
    try {
      return await drainOnce(ctx);
    } catch (error) {
      const delay = Math.min(DRAIN_RETRY_MAX_MS, DRAIN_RETRY_FIRST_MS * 2 ** attempt);
      console.error(
        JSON.stringify({
          message: "sending a workspace's events failed; trying again",
          attempt: attempt + 1,
          retryInMs: delay,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      // Fresh mark (deletes nothing): the next event does not start a second drain beside this one.
      await ctx.runMutation(SENT, { lastSeq: 0, more: true });
      await ctx.scheduler.runAfter(delay, DRAIN, { attempt: attempt + 1 });
      return 0;
    }
  },
});

/** One run of the drain; throws when a send failed (the rows stay). */
async function drainOnce(ctx: {
  env: Record<string, unknown>;
  runQuery(ref: unknown, args: unknown): Promise<unknown>;
  runMutation(ref: unknown, args: unknown): Promise<unknown>;
}): Promise<number> {
  const queue = ctx.env.EVENTS as Queue<BrigadeEvent>;
  let count = 0;
  for (let batch = 0; batch < DRAIN_BATCHES_PER_RUN; batch++) {
    const next = (await ctx.runQuery(PENDING, {})) as Batch | null;
    if (next === null) {
      await ctx.runMutation(SENT, { lastSeq: 0, more: false });
      return count;
    }
    if (next.dropped.length > 0) {
      console.error(
        JSON.stringify({ message: "event too large or unreadable, dropped", ids: next.dropped }),
      );
    }
    if (next.bodies.length > 0) {
      // Bounded as on the DO: a Queue that never answers must not hold the shard's alarm.
      await within(
        queue.sendBatch(next.bodies.map((body) => ({ body, contentType: "json" as const }))),
        DRAIN_SEND_TIMEOUT_MS,
        "sendBatch",
      );
    }
    count += next.bodies.length;
    const last = batch === DRAIN_BATCHES_PER_RUN - 1;
    const left = (await ctx.runMutation(SENT, {
      lastSeq: next.lastSeq,
      more: !last,
      delivered: next.bodies.length > 0,
    })) as boolean;
    if (!left) return count;
  }
  return count;
}
