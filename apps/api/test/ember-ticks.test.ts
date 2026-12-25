// The Worker's lost-tick sweep (#192, src/ember-ticks.ts): every workspace on Ember has its shard sweep its ticks,
// and one that fails never stops the others.
import { env } from "cloudflare:workers";
import { describe, expect, test } from "vite-plus/test";
import { newId } from "@freecorps/brigade-schema";
import { setWorkspaceEngine, workspaceShard } from "../src/ember.ts";
import { sweepEmberTicks, tickSweepAge } from "../src/ember-ticks.ts";

const workspace = () => newId("ws", Date.now(), (n) => crypto.getRandomValues(new Uint8Array(n)));

describe("the lost-tick sweep from the Cron Trigger", () => {
  test("asks each workspace on Ember, and only those, carrying on past a shard that fails", async () => {
    const [a, b, old] = [workspace(), workspace(), workspace()];
    await setWorkspaceEngine(env.DB, a, "ember", Date.now());
    await setWorkspaceEngine(env.DB, b, "ember", Date.now());
    await setWorkspaceEngine(env.DB, old, "brigade", Date.now());
    const asked: { shard: string; fn: string }[] = [];
    const SHARD = {
      getByName: (shard: string) => ({
        async mutation(name: string, fn: string, args: unknown, identity: null, internal: boolean) {
          asked.push({ shard: name, fn });
          if (name === workspaceShard(a)) throw new Error("shard reset");
          // The real shard: an empty one has nothing to sweep.
          return (
            env.SHARD.getByName(shard) as unknown as {
              mutation(...a: unknown[]): Promise<unknown>;
            }
          ).mutation(name, fn, args, identity, internal);
        },
      }),
    } as unknown as Env["SHARD"];
    await sweepEmberTicks({ DB: env.DB, SHARD });
    const shards = asked.map((call) => call.shard);
    expect(shards).toContain(workspaceShard(a));
    expect(shards).toContain(workspaceShard(b));
    expect(shards).not.toContain(workspaceShard(old));
    expect(new Set(asked.map((call) => call.fn))).toEqual(new Set(["ticks:sweep"]));
    await env.DB.prepare('delete from workspace_engine where "workspaceId" in (?, ?, ?)')
      .bind(a, b, old)
      .run();
  });
});

test("a bounded sweep resumes an interrupted group and wraps past new IDs and shard failures", async () => {
  const db = env.DB;
  await db
    .prepare(`with recursive ids(i) as (values(1) union all select i+1 from ids where i < 2001)
     insert into workspace_engine ("workspaceId",engine,"switchedAt")
     select printf('ws_sweep%04d',i), 'ember', 0 from ids`)
    .run();
  const visits: string[] = [];
  const SHARD = {
    getByName: (shard: string) => ({
      async mutation() {
        visits.push(shard);
        if (shard === workspaceShard("ws_sweep0001")) throw new Error("unavailable");
        return { ok: true, value: null };
      },
    }),
  } as unknown as Env["SHARD"];
  let checkpoints = 0;
  const interrupted = {
    prepare: db.prepare.bind(db),
    batch: (statements: D1PreparedStatement[]) => {
      if (++checkpoints === 2) throw new Error("interrupted");
      return db.batch(statements);
    },
  } as unknown as D1Database;
  await sweepEmberTicks({ DB: interrupted, SHARD });
  expect(visits).toHaveLength(40);
  expect(await tickSweepAge(db, "ws_sweep0001")).toBeTypeOf("number");
  expect(await tickSweepAge(db, "ws_sweep0021")).toBeNull();
  await setWorkspaceEngine(db, "ws_sweep0000", "ember", Date.now());
  await sweepEmberTicks({ DB: db, SHARD });
  expect(visits[40]).toBe(workspaceShard("ws_sweep0021"));
  expect(visits).toHaveLength(1040);
  await sweepEmberTicks({ DB: db, SHARD });
  expect(new Set(visits).size).toBe(2001);
  expect(visits.at(-1)).toBe(workspaceShard("ws_sweep2001"));
  await sweepEmberTicks({ DB: db, SHARD });
  expect(visits.filter((id) => id === workspaceShard("ws_sweep0001"))).toHaveLength(2);
  expect(visits).toContain(workspaceShard("ws_sweep0000"));
  await db.prepare(`delete from workspace_engine where "workspaceId" glob 'ws_sweep*'`).run();
  await db.prepare("update tick_sweep set cursor='', ceiling=null").run();
});
