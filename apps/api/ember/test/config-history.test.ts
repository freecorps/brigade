// RFC 0016 experiment only. Isolated typed rows on the same Ember engine as workspace.test.ts.
// One engine per workspace. The production route is serialized in alert_routes.data.
import {
  createEngine,
  defineSchema,
  defineTable,
  defineTriggers,
  mutationGeneric,
  queryGeneric,
  v,
  type DataModelFromSchema,
  type DefineTriggers,
  type Identity,
  type MutationBuilder,
  type QueryBuilder,
} from "@freecorps/ember-server";
import { createNodeSqliteDriver } from "@freecorps/ember-server/testing";
import { expect, test } from "vite-plus/test";

const schema = defineSchema({
  tables: {
    routes: defineTable({ position: v.number(), privateValue: v.string() }),
    history: defineTable({
      route: v.string(),
      actor: v.string(),
      at: v.number(),
      field: v.literal("position"),
      before: v.number(),
      after: v.number(),
    }),
    events: defineTable({ route: v.string(), type: v.literal("alert_route.moved") }),
  },
});

type Model = DataModelFromSchema<typeof schema>;
const triggers = defineTriggers as DefineTriggers<Model>;
const mutation: MutationBuilder<Model, "public"> = mutationGeneric;
const query: QueryBuilder<Model, "public"> = queryGeneric;

function administrator(identity: Identity | null, workspace: string) {
  const role = identity?.claims?.role;
  if (!identity || identity.claims?.ws !== workspace || (role !== "owner" && role !== "admin"))
    throw new Error("forbidden");
  return identity.subject;
}

function shard(workspace: string, rejectHistory = false) {
  const engine = createEngine({
    schema,
    driver: createNodeSqliteDriver(),
    triggers: triggers({
      routes(ctx, change) {
        if (change.operation !== "update") return;
        const before = change.oldDoc.position;
        const after = change.newDoc.position;
        if (before === after) return;
        ctx.db.insert("history", {
          route: change.id,
          actor: administrator(ctx.auth.getUserIdentity(), workspace),
          at: ctx.now,
          field: "position",
          before,
          after,
        });
      },
      history() {
        if (rejectHistory) throw new Error("history unavailable");
      },
    }),
    functions: {
      routes: {
        seed: mutation({
          handler(ctx) {
            return ctx.db.insert("routes", { position: 0, privateValue: "excluded" });
          },
        }),
        move: mutation({
          args: { position: v.number() },
          handler(ctx, { position }) {
            administrator(ctx.auth.getUserIdentity(), workspace);
            const row = ctx.db.query("routes").first();
            if (!row) throw new Error("missing route");
            // Stage the event first so the failure case must roll it back as well.
            ctx.db.insert("events", { route: row._id, type: "alert_route.moved" });
            ctx.db.patch(row._id, { position, privateValue: "also excluded" });
          },
        }),
        inspect: query({
          handler(ctx) {
            administrator(ctx.auth.getUserIdentity(), workspace);
            return {
              position: ctx.db.query("routes").first()?.position,
              events: ctx.db.query("events").collect().length,
              history: ctx.db.query("history").collect(),
            };
          },
        }),
      },
    },
  });
  engine.migrate();
  const route = engine.runMutation("routes:seed", {}).value;
  return {
    route,
    move: (identity: Identity | null) =>
      engine.runMutation("routes:move", { position: 1 }, { identity }),
    inspect: (identity: Identity | null) =>
      engine.runQuery("routes:inspect", {}, { identity }).value,
  };
}

const user = (role: string, ws = "a"): Identity => ({
  subject: "usr_" + role,
  claims: { role, ws },
});
const admin = user("admin");
const initial = { position: 0, events: 0, history: [] };

test("only this workspace's administrators can see or write route history", () => {
  const a = shard("a");
  const b = shard("b");
  for (const identity of [null, user("viewer"), user("responder"), user("owner", "b")]) {
    expect(() => a.move(identity)).toThrow(/forbidden/);
    expect(() => a.inspect(identity)).toThrow(/forbidden/);
  }
  expect(a.inspect(admin)).toEqual(initial);
  a.move(admin);
  const snapshot = a.inspect(user("owner"));
  expect(snapshot).toEqual({
    position: 1,
    events: 1,
    history: [
      {
        _id: expect.any(String),
        _creationTime: expect.any(Number),
        route: a.route,
        actor: admin.subject,
        at: expect.any(Number),
        field: "position",
        before: 0,
        after: 1,
      },
    ],
  });
  expect(b.inspect(user("admin", "b"))).toEqual(initial);
  expect(() => b.inspect(admin)).toThrow(/forbidden/);
});

test("a failed history insert aborts both the edit and its staged outbox event", () => {
  const a = shard("a", true);
  expect(() => a.move(admin)).toThrow(/history unavailable/);
  expect(a.inspect(admin)).toEqual(initial);
});
