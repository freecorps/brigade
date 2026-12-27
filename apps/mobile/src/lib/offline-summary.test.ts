// Read-only trial (RFC 0016). Keep this out of the app until the device storage policy is settled.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { IncidentRow } from "@freecorps/brigade-schema";
import { expect, test, vi } from "vite-plus/test";
import { membershipsStore, openingOf, type Membership, type MembershipsStore } from "./memberships";
import { onCallView, type OnCallView } from "./oncall";

const ttl = 15 * 60_000;
const now = Date.parse("2026-10-05T12:00:00Z");
const scope = { origin: "https://one.example", user: "ana", session: "first", workspace: "acme" };
type Scope = typeof scope;
type Active = Pick<IncidentRow, "number" | "severity">;

function summary(db: DatabaseSync) {
  db.exec(
    "create table if not exists snapshot (slot integer primary key, scope text, synced integer, data text)",
  );
  const clear = () => db.exec("delete from snapshot");
  return {
    clear,
    confirmed(owner: Scope, synced: number, active: Active[], onCall: OnCallView) {
      const next = onCall.next[0];
      const data = {
        active: active.slice(0, 20).map(({ number, severity }) => ({ number, severity })),
        total: active.length,
        next: next ? { schedule: next.schedule.id, start: next.start, end: next.end } : null,
      };
      try {
        db.prepare("insert or replace into snapshot values (1, ?, ?, ?)").run(
          JSON.stringify(owner),
          synced,
          JSON.stringify(data),
        );
        return true;
      } catch {
        clear();
        return false;
      }
    },
    offline(owner: Scope, time: number) {
      const row = db.prepare("select scope,synced,data from snapshot").get();
      if (!row) return null;
      const age = time - Number(row.synced);
      if (row.scope !== JSON.stringify(owner) || age < 0 || age >= ttl) {
        clear();
        return null;
      }
      return {
        synced: row.synced,
        age,
        readOnly: true,
        data: JSON.parse(String(row.data)) as unknown,
      };
    },
  };
}

const view = onCallView(
  [
    {
      id: "platform",
      name: "Platform",
      timeZone: "UTC",
      createdBy: "bia",
      createdAt: 0,
      updatedAt: 0,
      layers: [
        {
          id: "weekly",
          name: "",
          members: ["bia", "ana"],
          startDate: "2026-10-05",
          handoffTime: "09:00",
          unit: "weeks",
          count: 1,
        },
      ],
    },
  ],
  [],
  scope.user,
  now,
);
const active = [{ number: 7, severity: "sev1", title: "private", acked: true }] as const;

// One subscription per session. Discard an outstanding query's result even if the same user
// signs back in or regains access before it settles.
function bindSummary(cache: ReturnType<typeof summary>, store: MembershipsStore, owner: Scope) {
  let generation = 0;
  const unsubscribe = store.subscribe(() => {
    generation++;
    const state = store.current(owner.user);
    const opening = openingOf(state);
    if (
      !state ||
      (opening.kind !== "pending" &&
        (opening.kind !== "open" || opening.workspaceId !== owner.workspace))
    )
      cache.clear();
  });
  return {
    dispose() {
      generation++;
      unsubscribe();
      cache.clear();
    },
    read(time: number) {
      const state = store.current(owner.user);
      const opening = openingOf(state);
      if (
        !state?.error ||
        state.loading ||
        opening.kind !== "open" ||
        opening.workspaceId !== owner.workspace
      )
        return null;
      return cache.offline(owner, time);
    },
    async refresh(query: Promise<{ synced: number; rows: Active[]; shifts: OnCallView }>) {
      const mine = ++generation;
      const result = await query;
      const state = store.current(owner.user);
      const opening = openingOf(state);
      if (
        mine !== generation ||
        state?.loading ||
        state?.error ||
        opening.kind !== "open" ||
        !opening.listed ||
        opening.workspaceId !== owner.workspace
      )
        return false;
      return cache.confirmed(owner, result.synced, result.rows, result.shifts);
    },
  };
}

test.each(["revocation", "logout", "workspace switch", "instance switch"])(
  "a late result cannot restore data after %s",
  async (reason) => {
    using db = new DatabaseSync(":memory:");
    const cache = summary(db);
    const acme: Membership = { id: scope.workspace, name: "Acme", role: "owner" };
    const other = { ...acme, id: "other" };
    let list: Membership[] | undefined;
    const store = membershipsStore({
      list: async () => list,
      read: async () =>
        JSON.stringify({
          userId: scope.user,
          workspaceId: acme.id,
          name: acme.name,
          role: acme.role,
        }),
      write: async () => {},
      remove: async () => {},
    });
    cache.confirmed(scope, now, [...active], view);
    const bound = bindSummary(cache, store, scope);
    store.own(scope.user);
    await vi.waitFor(() =>
      expect(bound.read(now + 1000)).toMatchObject({ age: 1000, readOnly: true }),
    );
    list = [acme, other];
    const reconnect = store.load();
    expect(bound.read(now + 2000)).toBeNull();
    await reconnect;
    const result = { synced: now + 3000, rows: [], shifts: view };
    expect(await bound.refresh(Promise.resolve(result))).toBe(true);
    expect(cache.offline(scope, now + 4000)).toMatchObject({ age: 1000, data: { total: 0 } });
    const pending = Promise.withResolvers<typeof result>();
    const save = bound.refresh(pending.promise);
    if (reason === "logout") {
      await store.forget();
      store.own(scope.user);
    } else if (reason === "revocation") {
      list = [];
      await store.load();
      list = [acme];
    } else if (reason === "instance switch") {
      bound.dispose();
    } else {
      expect(await store.pick(other.id)).toBe(true);
      expect(await store.pick(acme.id)).toBe(true);
    }
    await store.load();
    await vi.waitFor(() =>
      expect(openingOf(store.current(scope.user))).toMatchObject({
        workspaceId: acme.id,
        listed: true,
      }),
    );
    pending.resolve(result);
    expect(await save).toBe(false);
    expect(cache.offline(scope, now + 5000)).toBeNull();
    bound.dispose();
  },
);

test("reopen without a network and replace only on a new confirmed result", ({
  onTestFinished,
}) => {
  const directory = mkdtempSync(join(tmpdir(), "summary-"));
  const path = join(directory, "demo.db");
  let db = new DatabaseSync(path);
  onTestFinished(() => {
    db.close();
    rmSync(directory, { recursive: true });
  });
  expect(summary(db).confirmed(scope, now, [...active], view)).toBe(true);
  db.close();
  db = new DatabaseSync(path);
  const cache = summary(db);
  expect(cache.offline(scope, now + 60000)).toEqual({
    synced: now,
    age: 60000,
    readOnly: true,
    data: {
      active: [{ number: 7, severity: "sev1" }],
      total: 1,
      next: {
        schedule: "platform",
        start: Date.parse("2026-10-12T09:00Z"),
        end: Date.parse("2026-10-19T09:00Z"),
      },
    },
  });
  cache.confirmed(scope, now + 61000, [], view);
  expect(cache.offline(scope, now + 62000)).toMatchObject({ age: 1000, data: { active: [] } });
});

test("discard on logout, membership loss, scope change, expiry or clock reversal", () => {
  const db = new DatabaseSync(":memory:");
  const cache = summary(db);
  for (const change of [
    { origin: "https://two.example" },
    { user: "bia" },
    { session: "second" },
    { workspace: "other" },
  ]) {
    cache.confirmed(scope, now, [...active], view);
    expect(cache.offline({ ...scope, ...change }, now)).toBeNull();
    expect(cache.offline(scope, now)).toBeNull();
  }
  for (const delta of [-1, ttl]) {
    cache.confirmed(scope, now, [...active], view);
    expect(cache.offline(scope, now + delta)).toBeNull();
  }
  cache.confirmed(scope, now, [...active], view);
  cache.clear();
  expect(cache.offline(scope, now)).toBeNull();
  db.close();
});

test("a full SQLite volume drops the summary without blocking the new server result", () => {
  const db = new DatabaseSync(":memory:");
  const cache = summary(db);
  cache.confirmed(scope, now, [...active], view);
  db.exec("pragma max_page_count=2");
  expect(cache.confirmed({ ...scope, workspace: "x".repeat(10000) }, now + 1, [], view)).toBe(
    false,
  );
  expect(cache.offline(scope, now + 2)).toBeNull();
  db.close();
});
