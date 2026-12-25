// Read-only trial (RFC 0016). Keep this out of the app until the device storage policy is settled.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { IncidentRow } from "@freecorps/brigade-schema";
import { expect, test } from "vite-plus/test";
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
