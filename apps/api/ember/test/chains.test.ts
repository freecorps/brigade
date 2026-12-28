// One chain per upkeep tick (ember/ticks.ts `tickAt`, `takeTick`): the shard's functions on a real engine, with a
// scheduler that keeps, runs, cancels and retries their jobs as Ember's does, on a clock the test moves.
import {
  createEngine,
  getFunctionName,
  internalMutationGeneric,
  queryGeneric,
  v,
  type MutationCtx,
  type QueryCtx,
} from "@freecorps/ember-server";
import { createNodeSqliteDriver } from "@freecorps/ember-server/testing";
import { newId, type Actor } from "@freecorps/brigade-schema";
import { describe, expect, test } from "vite-plus/test";
import schema from "../schema.ts";
import * as alerts from "../alerts.ts";
import * as events from "../events.ts";
import * as integrations from "../integrations.ts";
import * as migration from "../migration.ts";
import * as monitors from "../monitors.ts";
import * as paging from "../paging.ts";
import * as status from "../status.ts";
import * as ticks from "../ticks.ts";
import { JOBS, TICK_LEASE_MS, TICK_SKEW_MS, tickAt, type TickKey } from "../ticks.ts";
import { PAGE_QUEUE_GRACE_MS } from "../../src/paging.ts";
import type { BrigadeEvent } from "../../src/outbox.ts";
import { local } from "./stubs.ts";
import * as workspace from "../workspace.ts";

const T = Date.now();
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ANA = "usr_ana";
const BIA = "usr_bia";
const KEYS = Object.keys(JOBS) as TickKey[];

let ids = 0;
const id = (prefix: string) =>
  newId(prefix as never, T, (n) => {
    const bytes = new Uint8Array(n);
    new DataView(bytes.buffer).setUint32(0, ++ids);
    return bytes;
  });
const WS = id("ws");

const rows = queryGeneric({
  args: { table: v.string() },
  handler: (ctx: QueryCtx, { table }: { table: string }) =>
    (ctx.db as never as { query(t: string): { collect(): { data: string }[] } })
      .query(table)
      .collect()
      .map((row) => JSON.parse(row.data) as Record<string, unknown>),
} as never);
const eventRows = queryGeneric({
  args: {},
  handler: (ctx: QueryCtx) =>
    (ctx.db as never as { query(t: string): { collect(): { event: string }[] } })
      .query("events")
      .collect()
      .map((row) => JSON.parse(row.event) as unknown),
} as never);
const sql = internalMutationGeneric({
  args: { statement: v.string() },
  handler: (ctx, { statement }: { statement: string }) => (ctx as MutationCtx).sql.exec(statement),
});
/** Asks for tick `key` at each of `at`, in one mutation. */
const ask = internalMutationGeneric({
  args: { key: v.string(), at: v.unsafeAny() },
  handler: (ctx, { key, at }: { key: string; at: number[] }): null => {
    for (const one of at) tickAt(ctx as MutationCtx, one, key as TickKey);
    return null;
  },
});
const legacyTimers = internalMutationGeneric({
  args: {},
  handler: (ctx): null => {
    for (let n = 0; n < 201; n++) {
      const data = JSON.stringify({ id: `timer${n}`, at: T + 10 * MINUTE - n });
      (ctx as MutationCtx).db.insert("escalation_timers", { id: `timer${n}`, data });
    }
    return null;
  },
});

type Job = {
  id: string;
  fn: string;
  args: unknown;
  /** The time it was scheduled for, which a retry keeps. */
  runAt: number;
  /** When it runs: `runAt`, or its retry. */
  next: number;
  attempts: number;
  running: boolean;
};
type Out = {
  value: unknown;
  scheduled: { id: string; fn: string; args: unknown; runAt: number }[];
  cancelled: string[];
};

function shard() {
  let clock = T;
  /** How far the functions' clock is behind the scheduler's, for the next job alone. */
  let behind = 0;
  let jobs: Job[] = [];
  const ran: { fn: string; at: number }[] = [];
  /** Times each function still throws, after its work. */
  const failures = new Map<string, number>();
  /** What a probe does with a push; set by the test. */
  const probe = { configure: async (): Promise<{ ok: boolean }> => ({ ok: true }) };
  const sent: string[] = [];
  let listing = true;

  const pending = (job: Job) => ({
    id: job.id,
    _creationTime: T,
    name: job.fn,
    args: job.args,
    scheduledTime: job.runAt,
    state: { kind: "pending" },
    attempts: job.attempts,
  });
  const engine = createEngine({
    schema,
    driver: createNodeSqliteDriver(),
    functions: {
      workspace,
      alerts,
      events,
      integrations,
      local,
      migration,
      monitors,
      paging,
      status,
      ticks,
      test: { rows, eventRows, sql, ask, legacyTimers },
    } as never,
    now: () => clock - behind,
    scheduledFunctions: {
      get: (one: string) => {
        const job = jobs.find((j) => j.id === one);
        return job ? pending(job) : null;
      },
      list: ({ limit }: { limit: number }) => {
        if (!listing) throw new Error("jobs could not be read");
        return jobs
          .filter((job) => !job.running)
          .slice(0, limit)
          .map(pending);
      },
    } as never,
  });
  engine.migrate();

  const apply = (out: Out) => {
    for (const job of out.scheduled) {
      jobs.push({ ...job, next: job.runAt, attempts: 0, running: false });
    }
    // Ember cancels only a job that has not started.
    jobs = jobs.filter((job) => job.running || !out.cancelled.includes(job.id));
    return out.value;
  };
  const call = (fn: string, args: unknown = {}, opts?: unknown) => {
    const left = failures.get(fn) ?? 0;
    if (left > 0) {
      failures.set(fn, left - 1);
      throw new Error(`${fn} failed`);
    }
    return apply(engine.runMutation(fn, args, opts as never) as unknown as Out);
  };
  const runMutation = async (ref: unknown, args: unknown) =>
    call(getFunctionName(ref as never), args);
  const handler = (fn: unknown) =>
    (fn as { handler(ctx: unknown, args: unknown): Promise<unknown> }).handler(
      { env: { PROBE: { getByName: () => probe }, DB: {} }, runMutation },
      {},
    );
  /** `local:send`'s leases (ember/local.ts, which runs only in workerd: test/ember.test.ts), every page sent. */
  const sendLocal = async () => {
    for (let batch = 0; batch < 5; batch++) {
      const due = call("paging:overdue", batch === 0 ? {} : { more: true }) as {
        event: BrigadeEvent;
        tries: number;
      }[];
      if (due.length === 0) break;
      for (const { event, tries } of due) {
        sent.push(event.id);
        call("paging:localDone", { eventId: event.id, tries, sent: true });
      }
    }
  };
  const start = async (job: Job) => {
    ran.push({ fn: job.fn, at: clock });
    if (job.fn === "monitors:tick") await handler(monitors.tick);
    else if (job.fn === "status:push") await handler(status.push);
    else if (job.fn === "status:domainCheck") await handler(status.domainCheck);
    else if (job.fn === "local:send") await sendLocal();
    else call(job.fn, job.args);
  };
  const isTick = (job: Job) => (Object.values(JOBS) as string[]).includes(job.fn);

  const s = {
    call,
    ran,
    failures,
    probe,
    sent,
    now: () => clock,
    breakListing: () => (listing = false),
    /** The clock steps back `ms` just as the next job starts, for that job alone. */
    stepBack: (ms: number) => (behind = ms),
    mutate: (name: string, args: unknown, as = ANA) =>
      call(
        "workspace:mutate",
        { name, args },
        { identity: { subject: as, claims: { role: "owner", ws: WS } } },
      ),
    table: (name: string) =>
      engine.runQuery("test:rows", { table: name }).value as Record<string, unknown>[],
    events: (type: string) =>
      (engine.runQuery("test:eventRows", {}).value as BrigadeEvent[]).filter(
        (event) => event.type === type,
      ),
    /** The pending jobs of tick `key`: its chains. */
    chains: (key: TickKey) =>
      jobs.filter((job) => job.fn === JOBS[key]).map((job) => job.runAt - T),
    row: (key: TickKey) =>
      (
        call("test:sql", { statement: "select key, at from ember_ticks" }) as {
          key: string;
          at: number;
        }[]
      ).find((row) => row.key === key)?.at,
    /** A job of tick `key` beside its current one, as an older version left them. */
    extra: (key: TickKey, at: number) =>
      jobs.push({
        id: `extra${++ids}`,
        fn: JOBS[key],
        args: {},
        runAt: at,
        next: at,
        attempts: 0,
        running: false,
      }),
    /** Loses every job of tick `key`; answers them, to be found again later. */
    lose: (key: TickKey) => {
      const lost = jobs.filter((job) => job.fn === JOBS[key]);
      jobs = jobs.filter((job) => job.fn !== JOBS[key]);
      return lost;
    },
    find: (lost: Job[]) => jobs.push(...lost),
    /** Moves the clock and runs nothing: the scheduler is late. */
    sleep: (ms: number) => (clock += ms),
    /** Moves the clock, running each upkeep job at its time; one that throws is retried, five times in all. */
    advance: async (ms: number) => {
      const until = clock + ms;
      for (;;) {
        const [job] = jobs
          .filter((one) => isTick(one) && one.next <= until)
          .sort((a, b) => a.next - b.next);
        if (!job) break;
        clock = Math.max(clock, job.next);
        job.running = true;
        try {
          await start(job);
          jobs = jobs.filter((one) => one !== job);
        } catch {
          job.running = false;
          job.attempts++;
          job.next = clock + SECOND * 2 ** (job.attempts - 1);
          if (job.attempts >= 5) jobs = jobs.filter((one) => one !== job);
        }
        behind = 0;
      }
      clock = until;
    },
  };

  const server = (name: string, args: unknown, actor: Actor) =>
    expect(call("workspace:serverMutate", { name, args, actor })).toEqual({ ok: true });
  const as = (user: string): Actor => ({ kind: "user", id: user, role: "owner" });
  server("workspace.create", { id: WS, name: "Acme" }, as(ANA));
  for (const user of [ANA, BIA]) {
    server("member.sync", { id: user, name: user, role: "owner" }, as(user));
  }
  // What creating the workspace armed is not the tests' subject.
  jobs = [];
  call("test:sql", { statement: "delete from ember_ticks" });
  return s;
}
type Shard = ReturnType<typeof shard>;

function monitor(s: Shard): string {
  const mon = id("mon");
  expect(
    s.mutate("monitor.createHttp", {
      id: mon,
      name: "Checkout",
      url: "https://example.com/health",
      method: "GET",
      expectedStatus: null,
      keyword: null,
      intervalSeconds: 60,
      timeoutSeconds: 5,
      regions: ["weur"],
    }),
  ).toEqual({ ok: true });
  return mon;
}
const pause = (s: Shard, mon: string, paused: boolean) =>
  expect(s.mutate("monitor.setPaused", { id: mon, paused })).toEqual({ ok: true });

/** An incident whose escalation pages level 1 now and level 2 five minutes later. */
function escalating(s: Shard): number {
  for (const user of [ANA, BIA]) {
    expect(
      s.mutate(
        "device.register",
        {
          id: id("dev"),
          platform: "ios",
          environment: "sandbox",
          pushToken: (user === ANA ? "1" : "2").repeat(64),
          voipToken: null,
          publicKey: `B${"A".repeat(86)}`,
        },
        user,
      ),
    ).toEqual({ ok: true });
  }
  const level = (user: string) => ({
    id: id("lvl"),
    targets: [{ kind: "member", id: user }],
    timeoutMinutes: 5,
  });
  expect(
    s.mutate("escalation.createPolicy", {
      id: id("esc"),
      name: "Checkout",
      levels: [level(BIA), level(ANA)],
      repeat: 0,
      isDefault: true,
    }),
  ).toEqual({ ok: true });
  expect(
    s.mutate("incident.declare", { id: id("inc"), title: "Checkout is down", severity: "sev1" }),
  ).toEqual({ ok: true });
  const [declared] = s.events("incident.declared");
  expect(s.call("paging:plan", { event: declared })).toMatchObject({ send: true });
  const run = s.table("incidents")[0]!.escalation as { status: string; nextAt: number };
  expect(run.status).toBe("running");
  return run.nextAt;
}
const levels = (s: Shard) =>
  s.events("escalation.paged").map((event) => ({
    level: (event.data as { level: number }).level,
    at: Date.parse(event.time),
  }));

describe("every tick kind keeps one chain", () => {
  test.each(KEYS)("%s: an earlier time replaces the pending tick; a later one leaves it", (key) => {
    const s = shard();
    s.call("test:ask", { key, at: [T + 10 * MINUTE] });
    s.call("test:ask", { key, at: [T + 5 * MINUTE] });
    s.call("test:ask", { key, at: [T + 20 * MINUTE] });
    expect(s.chains(key)).toEqual([5 * MINUTE]);
    expect(s.row(key)).toBe(T + 5 * MINUTE);
  });

  test.each(KEYS)("%s: two changes in one turn leave one tick, at the earliest", (key) => {
    const s = shard();
    s.call("test:ask", { key, at: [T + 9 * MINUTE, T + 3 * MINUTE, T + 6 * MINUTE, T + MINUTE] });
    expect(s.chains(key)).toEqual([MINUTE]);
  });

  test.each(KEYS)("%s: a tick that is not the current one does nothing", async (key) => {
    const s = shard();
    s.call("test:ask", { key, at: [T + 10 * MINUTE] });
    s.extra(key, T + MINUTE);
    s.extra(key, T + 2 * MINUTE);
    await s.advance(3 * MINUTE);
    expect(s.ran.map((run) => run.fn)).toEqual([JOBS[key], JOBS[key]]);
    // Neither took the current one's place, and neither scheduled another.
    expect(s.row(key)).toBe(T + 10 * MINUTE);
    expect(s.chains(key)).toEqual([10 * MINUTE]);
  });

  test.each(KEYS)("%s: moving its tick leaves every other kind's job and row alone", (key) => {
    const s = shard();
    for (const one of KEYS) s.call("test:ask", { key: one, at: [T + 10 * MINUTE] });
    s.call("test:ask", { key, at: [T + 5 * MINUTE] });
    for (const one of KEYS) {
      const at = one === key ? 5 * MINUTE : 10 * MINUTE;
      expect([one, s.chains(one), s.row(one)]).toEqual([one, [at], T + at]);
    }
  });

  test.each(KEYS)("%s: a lost tick is scheduled again by the sweep, once", (key) => {
    const s = shard();
    s.call("test:ask", { key, at: [T + MINUTE] });
    s.lose(key);
    s.sleep(MINUTE + TICK_LEASE_MS);
    // At its lease's end it may still be only late.
    expect(s.call("ticks:sweep")).toEqual([]);
    s.sleep(1);
    expect(s.call("ticks:sweep")).toEqual([key]);
    expect(s.chains(key)).toEqual([s.now() - T]);
    expect(s.row(key)).toBe(s.now());
    expect(s.call("ticks:sweep")).toEqual([]);
  });

  test.each(KEYS)(
    "%s: a clock that steps back as the tick starts does not lose it",
    async (key) => {
      const s = shard();
      const at = T + 5 * MINUTE;
      s.call("test:ask", { key, at: [at] });
      s.stepBack(1);
      await s.advance(5 * MINUTE);
      // Early by its own clock, then again at the row's time, which takes it.
      expect(s.ran).toEqual([
        { fn: JOBS[key], at },
        { fn: JOBS[key], at },
      ]);
      expect(s.row(key)).not.toBe(at);
      expect(s.chains(key)).toEqual([]);
    },
  );

  test("a replaced tick that could not be cancelled still ends, and never fails the change", async () => {
    const s = shard();
    const mon = monitor(s);
    await s.advance(SECOND);
    s.breakListing();
    pause(s, mon, true);
    pause(s, mon, false);
    expect(s.chains("monitors").length).toBeGreaterThan(1);
    await s.advance(3 * MINUTE);
    expect(s.chains("monitors")).toHaveLength(1);
  });
});

describe("the monitors' chain", () => {
  test("pausing and resuming a monitor many times leaves one", async () => {
    const s = shard();
    const mon = monitor(s);
    await s.advance(10 * SECOND);
    for (let n = 0; n < 10; n++) {
      pause(s, mon, true);
      await s.advance(SECOND);
      pause(s, mon, false);
      await s.advance(SECOND);
    }
    expect(s.chains("monitors")).toHaveLength(1);
    s.ran.length = 0;
    await s.advance(10 * MINUTE);
    expect(s.ran).toHaveLength(10);
    expect(s.chains("monitors")).toHaveLength(1);
  });

  test("the extra chains an older version left end by themselves, and the monitors stay checked", async () => {
    const s = shard();
    monitor(s);
    await s.advance(10 * SECOND);
    for (let n = 1; n <= 20; n++) s.extra("monitors", s.now() + n * 2900);
    expect(s.chains("monitors")).toHaveLength(21);
    await s.advance(2 * MINUTE);
    expect(s.chains("monitors")).toHaveLength(1);
    s.ran.length = 0;
    await s.advance(10 * MINUTE);
    // Once a minute: no check lost, none twice.
    expect(s.ran).toHaveLength(10);
  });

  test("jobs that come just before the current one, as if the clock stepped back, make no chain", async () => {
    const s = shard();
    monitor(s);
    await s.advance(10 * SECOND);
    for (let turn = 0; turn < 3; turn++) {
      const at = s.row("monitors")!;
      for (let n = 1; n <= 20; n++) s.extra("monitors", at - n * 45);
      expect(20 * 45).toBeLessThan(TICK_SKEW_MS);
      await s.advance(at - s.now() + SECOND);
      expect(s.chains("monitors")).toHaveLength(1);
    }
    s.ran.length = 0;
    await s.advance(10 * MINUTE);
    expect(s.ran).toHaveLength(10);
  });

  test("a monitor changed while the tick runs is pushed at once, on one chain", async () => {
    const s = shard();
    const mon = monitor(s);
    let pushes = 0;
    s.probe.configure = async () => {
      // The tick is an action, between its `check` and its `arm`: the change replaces its fallback.
      if (++pushes === 1) pause(s, mon, true);
      if (pushes === 2) pause(s, mon, false);
      return { ok: true };
    };
    await s.advance(6 * SECOND);
    expect(pushes).toBe(3);
    expect(s.chains("monitors")).toHaveLength(1);
    await s.advance(5 * MINUTE);
    expect(s.chains("monitors")).toHaveLength(1);
  });

  test("a tick that dies between its check and its arm goes on from its fallback, on one chain", async () => {
    const s = shard();
    monitor(s);
    s.failures.set("monitors:arm", 1);
    await s.advance(30 * SECOND);
    // The action was run again and found its fallback in place: nothing to do.
    expect(s.ran).toHaveLength(2);
    expect(s.chains("monitors")).toEqual([MINUTE]);
    await s.advance(5 * MINUTE);
    expect(s.ran).toHaveLength(7);
    expect(s.chains("monitors")).toHaveLength(1);
  });
});

describe("paging loses nothing when a tick is replaced", () => {
  test("a level fires on time after an earlier tick took its tick's place, beside old chains", async () => {
    const s = shard();
    const nextAt = escalating(s);
    expect(s.row("paging")).toBe(nextAt);
    // As an older version left them: one before the level is due, one as it is due, one after.
    s.extra("paging", T + MINUTE);
    s.extra("paging", nextAt);
    s.extra("paging", nextAt + SECOND);
    // Something else needs the tick first: the level's own is cancelled, and comes back when this one has run.
    s.call("test:ask", { key: "paging", at: [T + 2 * MINUTE] });
    expect(s.chains("paging")).not.toContain(nextAt - T);
    await s.advance(3 * MINUTE);
    expect(s.row("paging")).toBe(nextAt);
    expect(s.chains("paging")).toEqual([nextAt - T]);
    await s.advance(3 * MINUTE);
    expect(levels(s)).toEqual([
      { level: 1, at: T },
      { level: 2, at: nextAt },
    ]);
  });

  test("a level fires on time when the clock steps back as its tick starts", async () => {
    const s = shard();
    const nextAt = escalating(s);
    // Past the shard's own send, so the next job is the level's tick.
    await s.advance(nextAt - T - 1);
    s.stepBack(TICK_SKEW_MS - 1);
    await s.advance(1);
    expect(levels(s)).toEqual([
      { level: 1, at: T },
      { level: 2, at: nextAt },
    ]);
    expect(s.chains("paging")).toHaveLength(1);
  });

  test("a tick that throws is still the current one when it is retried, and a change meanwhile adds none", async () => {
    const s = shard();
    const nextAt = escalating(s);
    s.extra("paging", nextAt + MINUTE);
    s.failures.set("paging:tick", 2);
    await s.advance(nextAt - T);
    expect(levels(s)).toHaveLength(1);
    // Overdue and waiting for its retry: neither replaced nor cancelled.
    s.call("test:ask", { key: "paging", at: [s.now()] });
    expect(s.chains("paging")).toContain(nextAt - T);
    await s.advance(10 * SECOND);
    expect(levels(s)).toEqual([
      { level: 1, at: T },
      { level: 2, at: nextAt + 3 * SECOND },
    ]);
    await s.advance(2 * MINUTE);
    // The old extra ran before the current one was due, and left it alone.
    expect(s.row("paging")).toBeGreaterThan(s.now());
    expect(s.chains("paging")).toHaveLength(1);
  });

  test("a current tick that is lost is started again by the sweep, once, even if the lost one turns up", async () => {
    const s = shard();
    const nextAt = escalating(s);
    const lost = s.lose("paging");
    await s.advance(nextAt - T + TICK_LEASE_MS + SECOND);
    expect(levels(s)).toHaveLength(1);
    expect(s.call("ticks:sweep")).toEqual(["paging"]);
    s.find(lost);
    // Both are due now, and the level has another after it, so each would go on: only one may.
    await s.advance(0);
    expect(levels(s).map((page) => page.level)).toEqual([1, 2]);
    expect(s.call("ticks:sweep")).toEqual([]);
    s.call("test:ask", { key: "paging", at: [s.now() + MINUTE] });
    s.find(lost.map((job) => ({ ...job, id: "again", running: false })));
    await s.advance(0);
    expect(s.row("paging")).toBe(s.now() + MINUTE);
    expect(s.chains("paging")).toHaveLength(1);
  });

  test("a tick scheduling itself in its own transaction leaves one chain, at the earliest level", async () => {
    const s = shard();
    s.call("test:legacyTimers");
    s.extra("paging", T + SECOND);
    s.call("test:ask", { key: "paging", at: [T + 5 * MINUTE] });
    s.call("test:ask", { key: "paging", at: [T] });
    // Three pages of the old index, each at once, then the earliest timer.
    await s.advance(10 * SECOND);
    expect(s.chains("paging")).toEqual([10 * MINUTE - 200]);
    expect(s.row("paging")).toBe(T + 10 * MINUTE - 200);
  });

  test("the shard's own send leases every late page in one run, and one that is not current none", async () => {
    const s = shard();
    const declared: string[] = [];
    for (let n = 0; n < 45; n++) {
      s.mutate("incident.declare", { id: id("inc"), title: `Down ${n}`, severity: "sev1" });
    }
    declared.push(...s.events("incident.declared").map((event) => event.id));
    s.extra("local", T + SECOND);
    await s.advance(PAGE_QUEUE_GRACE_MS - 1);
    expect(s.sent).toEqual([]);
    expect(s.chains("local")).toEqual([PAGE_QUEUE_GRACE_MS]);
    await s.advance(1);
    expect(s.sent.toSorted()).toEqual(declared.toSorted());
    // Nothing is left to watch: no chain either.
    await s.advance(5 * MINUTE);
    expect(s.chains("local")).toEqual([]);
  });

  test("turned back to the old engine and over again, each kind has one chain", async () => {
    const s = shard();
    for (const key of KEYS) s.call("test:ask", { key, at: [T + 5 * MINUTE] });
    s.call("migration:disarm");
    await s.advance(MINUTE);
    s.call("migration:arm");
    await s.advance(SECOND);
    const next = s.now() + 30 * MINUTE;
    for (const key of KEYS) s.call("test:ask", { key, at: [next] });
    // The ticks from before the turn back are still queued, and come while the new ones wait.
    await s.advance(10 * MINUTE);
    for (const key of KEYS) {
      expect([key, s.chains(key).length]).toEqual([key, 1]);
      expect([key, s.row(key)! > s.now()]).toEqual([key, true]);
    }
  });
});
