import {
  createEngine,
  internalMutationGeneric,
  v,
  type MutationCtx,
} from "@freecorps/ember-server";
import { createNodeSqliteDriver } from "@freecorps/ember-server/testing";
import { workspaceStore } from "../indexes.ts";
import { newId, timerPage, statusAlerts } from "@freecorps/brigade-schema";
import { describe, expect, test } from "vite-plus/test";
import schema from "../schema.ts";
import * as events from "../events.ts";
import * as paging from "../paging.ts";
import * as ticks from "../ticks.ts";
import { TICK_LEASE_MS } from "../ticks.ts";
import { local } from "./stubs.ts";
import * as workspace from "../workspace.ts";

const T = Date.now();
const WS = newId("ws", T, (n) => new Uint8Array(n).fill(3));
const owner = { kind: "user", id: "usr_ana", role: "owner" } as const;

/** A tick row as the scheduler left it: `at`, with no job behind it (it failed its attempts). */
const leave = internalMutationGeneric({
  args: { key: v.string(), at: v.number() },
  handler: (ctx: unknown, { key, at }: { key: string; at: number }) => {
    (ctx as MutationCtx).sql.exec(
      "insert into ember_ticks (key, at) values (?, ?) on conflict (key) do update set at = excluded.at",
      key,
      at,
    );
    return null;
  },
} as never);

const legacyTimers = internalMutationGeneric({
  args: {},
  handler(ctx) {
    const { db } = ctx as MutationCtx;
    for (let n = 0; n < 201; n++) {
      const id = "timer" + n;
      db.insert("escalation_timers", { id, data: JSON.stringify({ id, at: T + 10000 - n }) });
    }
  },
});

test("a paging tick resumes legacy timer batches and arms the earliest deadline", () => {
  const { engine } = shard();
  engine.runMutation("test:legacyTimers", {});
  engine.runMutation("test:leave", { key: "paging", at: T });
  for (const runAt of [T, T, T + 9800]) {
    const tick = engine.runMutation("paging:tick", {});
    expect(tick.usage!.documentsRead).toBeLessThan(240);
    expect(tick.scheduled).toMatchObject([{ fn: "paging:tick", runAt }]);
  }
});

const history = internalMutationGeneric({
  args: { seed: v.boolean() },
  handler(ctx, { seed }: { seed: boolean }) {
    const db = (ctx as MutationCtx).db;
    const store = workspaceStore(db as never, new Set(["escalation_timers", "alerts"]));
    if (seed) {
      for (let n = 0; n < 200; n++) {
        store.insert("escalation_timers", { id: "i" + n, at: T + 200 - n });
        store.insert("alerts", { id: "a" + n, resolvedAt: n ? T - 1 : null } as never);
      }
      db.insert("escalation_timers", { id: "old", data: JSON.stringify({ id: "old", at: T }) });
      return null;
    }
    return {
      timers: timerPage(store, 51).map((row) => row.at),
      alerts: statusAlerts(store, T).map((row) => row.id),
    };
  },
});
test("timers fall back during backfill then take one page with lookahead, keeping long-running outages", () => {
  const { engine } = shard();
  engine.runMutation("test:history", { seed: true });
  const read = () => engine.runMutation("test:history", { seed: false });
  expect((read().value as { timers: number[] }).timers).toHaveLength(201);
  expect(engine.runMutation("ticks:backfill", {}).value).toBe(1);
  const page = read();
  expect(page.value).toEqual({
    timers: Array.from({ length: 51 }, (_, n) => T + n),
    alerts: ["a0"],
  });
  expect(page.usage!.documentsRead).toBeLessThan(60);
});

function shard() {
  let clock = T;
  const engine = createEngine({
    schema,
    driver: createNodeSqliteDriver(),
    functions: { workspace, local, events, paging, ticks, test: { leave, history, legacyTimers } },
    now: () => clock,
  });
  engine.migrate();
  engine.runMutation("workspace:serverMutate", {
    name: "workspace.create",
    args: { id: WS, name: "Freecorps" },
    actor: owner,
  });
  return { engine, tick: (ms: number) => (clock += ms) };
}

describe("the lost-tick sweep", () => {
  test("a tick the scheduler gave up on is scheduled again, once; one still within its lease is left", () => {
    const { engine } = shard();
    // The paging tick failed its attempts long ago; the reminders tick is merely late, within its lease.
    engine.runMutation("test:leave", { key: "paging", at: T - 3 * TICK_LEASE_MS });
    engine.runMutation("test:leave", { key: "reminders", at: T - 1000 });
    engine.runMutation("test:leave", { key: "unknown", at: T - 3 * TICK_LEASE_MS });
    const swept = engine.runMutation("ticks:sweep", {});
    expect(swept.value).toEqual(["paging"]);
    expect(swept.scheduled.map((job) => job.fn)).toEqual(["paging:tick"]);
    // Scheduled again now: the next sweep leaves it to its new job.
    const again = engine.runMutation("ticks:sweep", {});
    expect(again.value).toEqual([]);
    expect(again.scheduled).toEqual([]);
  });

  test("a shard with no ticks has nothing to sweep", () => {
    const { engine } = shard();
    expect(engine.runMutation("ticks:sweep", {}).value).toEqual([]);
  });
});

describe("job retention", () => {
  test("every upkeep job the shard schedules keeps no _jobs row once it succeeded (retainMs: 0)", async () => {
    const modules: Record<string, Record<string, unknown>> = {
      paging,
      events,
      alerts: await import("../alerts.ts"),
      monitors: await import("../monitors.ts"),
      status: await import("../status.ts"),
      integrations: await import("../integrations.ts"),
      members: await import("../members.ts"),
      invitations: await import("../invitations.ts"),
    };
    const scheduled = [
      ...Object.values(ticks.JOBS),
      "events:drain",
      "members:repair",
      "invitations:repair",
    ];
    // `local:send` runs only in workerd: test/ember.test.ts checks it.
    for (const name of scheduled.filter((name) => name !== "local:send")) {
      const [module, fn] = name.split(":") as [string, string];
      expect({
        name,
        retainMs: (modules[module]?.[fn] as { retainMs?: number })?.retainMs,
      }).toEqual({
        name,
        retainMs: 0,
      });
    }
  });
});
