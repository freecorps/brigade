import {
  createEngine,
  internalMutationGeneric,
  type MutationCtx,
  v,
} from "@freecorps/ember-server";
import { createNodeSqliteDriver } from "@freecorps/ember-server/testing";
import { EXPORTS_PER_HOUR, newId, UPDATE_BODY_MAX } from "@freecorps/brigade-schema";
import { describe, expect, test, vi } from "vite-plus/test";
import { emberExports, workspacePostmortems } from "../../src/ember-exports.ts";
import { emberMutation } from "../../src/ember-workspace.ts";
import schema from "../schema.ts";
import * as events from "../events.ts";
import * as exportsModule from "../exports.ts";
import * as postmortems from "../postmortems.ts";
import { local } from "./stubs.ts";
import * as workspace from "../workspace.ts";

const T = Date.now();
const WS = newId("ws", T, (n) => new Uint8Array(n).fill(3));
const ANA = "usr_ana";
const owner = { kind: "user", id: ANA, role: "owner" } as const;
const viewer = { kind: "user", id: ANA, role: "viewer" } as const;

vi.mock("../../src/ember.ts", () => ({ workspaceEngine: async () => "ember" }));
vi.mock("../../src/ember-workspace.ts", () => ({ emberMutation: vi.fn() }));

const seed = internalMutationGeneric({
  args: { incidentId: v.string(), start: v.number(), body: v.optional(v.string()) },
  handler(
    ctx,
    { incidentId, start, body = "note" }: { incidentId: string; start: number; body?: string },
  ) {
    const { db } = ctx as MutationCtx;
    for (let seq = start; seq < start + 500; seq++) {
      const id = incidentId + ":" + seq;
      db.insert("timeline", {
        id,
        data: JSON.stringify({
          id,
          incidentId,
          seq,
          actor: ANA,
          at: T,
          kind: "update",
          body,
        }),
      });
      if (seq <= 600) {
        const user = "usr_" + seq;
        db.insert("members", {
          id: user,
          data: JSON.stringify({ id: user, name: user, role: "member", updatedAt: T }),
        });
      }
    }
  },
});

const seedTasks = internalMutationGeneric({
  args: { start: v.number() },
  handler(ctx, { start }: { start: number }) {
    const { db } = ctx as MutationCtx;
    for (let n = start; n < start + 500; n++) {
      const id = "task" + n;
      const incidentId = "other" + Math.floor(n / 50);
      db.insert("follow_ups", {
        id,
        data: JSON.stringify({ id, incidentId, status: "done", doneAt: T }),
      });
    }
  },
});

function shard() {
  let clock = T;
  const engine = createEngine({
    schema,
    driver: createNodeSqliteDriver(),
    functions: {
      workspace,
      local,
      events,
      exports: exportsModule,
      postmortems,
      test: { seed, seedTasks },
    },
    now: () => clock,
  });
  engine.migrate();
  const server = (name: string, args: unknown) =>
    engine.runMutation("workspace:serverMutate", { name, args, actor: owner }).value;
  const mutate = (name: string, args: unknown) =>
    engine.runMutation(
      "workspace:mutate",
      { name, args },
      { identity: { subject: ANA, claims: { role: "owner", ws: WS } } },
    ).value;
  const call = (fn: string, args: unknown) => engine.runMutation(fn, args).value;
  expect(server("workspace.create", { id: WS, name: "Freecorps" })).toEqual({ ok: true });
  expect(server("member.sync", { id: ANA, name: "Ana", role: "owner" })).toEqual({ ok: true });
  return { engine, mutate, server, call, tick: (ms: number) => (clock += ms) };
}

const exportId = (n: number) => newId("exp", T, (k) => new Uint8Array(k).fill(n));

describe("exports on Ember", () => {
  test("the Worker retries a redacted timeline across the read cap without reserving twice", async () => {
    const s = shard();
    const id = newId("inc", T, (n) => new Uint8Array(n).fill(4));
    s.mutate("incident.declare", { id, title: "Search slow" });
    expect(s.mutate("incident.postUpdate", { id, body: "erase this" })).toEqual({ ok: true });
    for (let start = 3; start < 16503; start += 500) s.call("test:seed", { incidentId: id, start });
    let starts = 0;
    let pages = 0;
    let redactedAt = 0;
    vi.mocked(emberMutation).mockImplementation(async (_env, _workspaceId, fn, args) => {
      if (fn === "exports:start") starts++;
      const result = s.engine.runMutation(fn, args);
      expect(result.usage!.documentsRead).toBeLessThan(540);
      if (fn === "exports:entries") {
        pages++;
        const page = result.value as exportsModule.ExportPage;
        if (
          page.ok &&
          page.kind === "more" &&
          page.timeline.some(
            (row) => row.kind === "update" && row.id === id + ":2" && row.body === "erase this",
          )
        ) {
          redactedAt = pages;
          expect(s.mutate("incident.deleteUpdate", { id, entryId: id + ":2" })).toEqual({
            ok: true,
          });
        }
      }
      return result.value;
    });
    const result = await emberExports({ SHARD: {} as Env["SHARD"] }).buildExport(WS, owner, {
      kind: "incident",
      incidentId: id,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const text = result.parts.map((part) => new TextDecoder().decode(part)).join("");
    expect(text).not.toContain("erase this");
    const file = JSON.parse(text);
    expect(file.members).toHaveLength(599);
    expect(file.incidents[0].timeline.map((row: { seq: number }) => row.seq)).toEqual(
      Array.from({ length: 16502 }, (_, i) => i + 1),
    );
    expect(starts).toBe(1);
    expect(redactedAt).toBeGreaterThan(0);
    expect(pages).toBe(redactedAt + 1 + Math.ceil(16502 / 256));
  }, 30000);

  test("a page of the longest updates fits in one answer", () => {
    const s = shard();
    const id = newId("inc", T, (n) => new Uint8Array(n).fill(4));
    s.mutate("incident.declare", { id, title: "Search slow" });
    const body = "\u3042".repeat(UPDATE_BODY_MAX);
    for (const start of [2, 502]) s.call("test:seed", { incidentId: id, start, body });
    const page = s.call("exports:entries", {
      workspaceId: WS,
      actor: owner,
      id,
    }) as exportsModule.ExportPage;
    expect(page).toMatchObject({ ok: true, kind: "more" });
  });

  test.each(["demotion", "removal"])(
    "access is checked again after %s during an export",
    (change) => {
      const s = shard();
      const id = newId("inc", T, (n) => new Uint8Array(n).fill(4));
      s.mutate("incident.declare", { id, title: "Search slow" });
      for (const start of [2, 502]) s.call("test:seed", { incidentId: id, start });
      const actor = { ...owner, id: "usr_bia" };
      expect(
        s.engine.runMutation("workspace:serverMutate", {
          actor,
          name: "member.sync",
          args: { id: actor.id, name: "Bia", role: "owner" },
        }).value,
      ).toEqual({ ok: true });
      const input = { workspaceId: WS, actor };
      const scope = { kind: "incident", incidentId: id };
      const args = { id: exportId(1), scope, incidents: 1, bytes: 1000 };
      expect(s.call("exports:start", { ...input, id: args.id, scope })).toMatchObject({ ok: true });
      const page = s.call("exports:entries", { ...input, id }) as exportsModule.ExportPage;
      if (!page.ok || page.kind !== "more") throw new Error("Expected a continuation");
      const result =
        change === "demotion"
          ? s.server("member.changeRole", { id: actor.id, from: "owner", to: "responder" })
          : s.server("member.remove", { id: actor.id, role: "owner", reason: "removed" });
      expect(result).toEqual({ ok: true });
      const refusal = { ok: false, code: change === "demotion" ? "forbidden" : "not_a_member" };
      expect(s.call("exports:entries", { ...input, id, cursor: page.cursor })).toEqual(refusal);
      expect(s.call("exports:members", { ...input, after: ANA })).toEqual(refusal);
      expect(s.call("exports:record", { ...input, args })).toEqual(refusal);
    },
  );

  test("each page respects the listed token scopes, creator role and revocation", () => {
    const s = shard();
    function token(n: number, scopes: string[]) {
      const id = newId("tok", T, (size) => new Uint8Array(size).fill(n));
      expect(s.server("apiToken.create", { id, name: "CI", scopes, expiresAt: null })).toEqual({
        ok: true,
      });
      return { kind: "token", id, by: ANA, role: "owner", scopes: ["data:export"] };
    }
    const readOnly = token(1, ["incident:read"]);
    const exporter = token(2, ["data:export"]);
    const page = (actor: typeof exporter) =>
      s.call("exports:members", { workspaceId: WS, actor, after: "" });
    const forbidden = { ok: false, code: "forbidden" };
    expect(page(readOnly)).toEqual(forbidden);
    expect(page({ ...exporter, scopes: [] })).toEqual(forbidden);
    expect(page(exporter)).toMatchObject({ ok: true });
    expect(s.server("member.changeRole", { id: ANA, from: "owner", to: "responder" })).toEqual({
      ok: true,
    });
    expect(page(exporter)).toEqual(forbidden);
    expect(s.server("apiToken.revoke", { id: exporter.id })).toEqual({ ok: true });
    expect(page(exporter)).toEqual({ ok: false, code: "unauthenticated" });
  });

  test("the opening and the entries come from the shard, and the hourly limit counts each start", () => {
    const s = shard();
    const incident = newId("inc", T, (n) => new Uint8Array(n).fill(4));
    expect(s.mutate("incident.declare", { id: incident, title: "Checkout is down" })).toEqual({
      ok: true,
    });
    const day = new Date(T).toISOString().slice(0, 10);
    const range = {
      workspaceId: WS,
      actor: owner,
      scope: { kind: "range", from: day, to: day },
      after: "",
    };
    expect(s.call("exports:range", range)).toEqual({
      ok: true,
      matches: [{ id: incident, declaredAt: T }],
      after: null,
    });
    expect(s.call("exports:range", { ...range, after: incident })).toMatchObject({ matches: [] });
    expect(s.call("exports:range", { ...range, actor: viewer })).toEqual({
      ok: false,
      code: "forbidden",
    });
    const scope = { kind: "incident", incidentId: incident };
    const started = s.call("exports:start", {
      workspaceId: WS,
      actor: owner,
      scope,
      id: exportId(1),
    }) as { ok: true; opening: string; incidentIds: string[] };
    expect(started).toMatchObject({ ok: true, incidentIds: [incident] });
    const entry = s.call("exports:entries", {
      workspaceId: WS,
      actor: owner,
      id: incident,
    });
    expect(entry).toMatchObject({ kind: "done", incident: { id: incident } });
    for (let n = 2; n <= EXPORTS_PER_HOUR; n++) {
      s.call("exports:start", { workspaceId: WS, actor: owner, scope, id: exportId(n) });
    }
    expect(
      s.call("exports:start", { workspaceId: WS, actor: owner, scope, id: exportId(99) }),
    ).toEqual({ ok: false, code: "rate_limited" });
  });

  test("a viewer, another workspace, or an incident that is not there are refused", () => {
    const s = shard();
    const scope = { kind: "incident", incidentId: "inc_missing" };
    expect(
      s.call("exports:start", { workspaceId: WS, actor: viewer, scope, id: exportId(1) }),
    ).toEqual({ ok: false, code: "forbidden" });
    expect(
      s.call("exports:start", { workspaceId: "ws_other", actor: owner, scope, id: exportId(1) }),
    ).toEqual({ ok: false, code: "not_found" });
    expect(
      s.call("exports:start", { workspaceId: WS, actor: owner, scope, id: exportId(1) }),
    ).toEqual({ ok: false, code: "not_found" });
    expect(
      s.call("exports:entries", { workspaceId: "ws_other", actor: owner, id: "inc_missing" }),
    ).toEqual({ ok: false, code: "not_found" });
  });
});

describe("postmortems on Ember", () => {
  test("the Worker completes a partial follow-up index before reserving the draft", async () => {
    const s = shard();
    const id = newId("inc", T, (n) => new Uint8Array(n).fill(5));
    s.mutate("incident.declare", { id, title: "Search slow" });
    for (let start = 0; start < 16500; start += 500) s.call("test:seedTasks", { start });
    const input = { workspaceId: WS, actor: owner, incidentId: id };
    expect(s.call("postmortems:requestDraft", input)).toBe("indexing");
    let batches = 0;
    vi.mocked(emberMutation).mockImplementation(async (_env, _workspaceId, fn, args) => {
      const result = s.engine.runMutation(fn, args);
      expect(result.usage!.documentsRead).toBeLessThan(250);
      if (result.value === "indexing") batches++;
      return result.value;
    });
    const worker = await workspacePostmortems({ SHARD: {} } as Env, WS);
    expect(await worker.requestPostmortemDraft(WS, owner, id)).toMatchObject({
      ok: true,
      source: { followUps: [] },
    });
    expect(batches).toBe(164);
  }, 30000);

  test("revisions need the incident and incident:read; a draft needs the incident", () => {
    const s = shard();
    expect(
      s.call("postmortems:revisions", {
        workspaceId: WS,
        actor: owner,
        incidentId: "inc_missing",
      }),
    ).toEqual({ ok: false, code: "not_found" });
    const incident = newId("inc", T, (n) => new Uint8Array(n).fill(5));
    s.mutate("incident.declare", { id: incident, title: "Search slow" });
    expect(
      s.call("postmortems:revisions", { workspaceId: WS, actor: owner, incidentId: incident }),
    ).toEqual({ ok: true, revisions: [] });
    expect(
      s.call("postmortems:requestDraft", {
        workspaceId: WS,
        actor: owner,
        incidentId: "inc_missing",
      }),
    ).toEqual({ ok: false, code: "not_found" });
    expect(
      s.call("postmortems:requestDraft", {
        workspaceId: "ws_other",
        actor: owner,
        incidentId: incident,
      }),
    ).toEqual({ ok: false, code: "not_found" });
  });
});
