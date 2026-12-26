// Derived fields live on the source document. Undo, deletion and the legacy copy use the same projection.
import {
  createEmberStore,
  type BrigadeTables,
  type EmberRowsReader,
  type EmberRowDoc,
  type FollowUpRow,
  type FollowUpScope,
} from "@freecorps/brigade-schema";

export function project(table: string, data: string) {
  if (table !== "follow_ups") return {};
  const row = JSON.parse(data) as FollowUpRow;
  return {
    incident: row.incidentId,
    state: row.status,
    owner: row.ownerId ?? "",
    due: row.dueDate ?? "~",
    completed: row.doneAt ?? -1,
  };
}

interface Bounds {
  eq(field: string, value: string | undefined): Bounds;
  gte(field: string, value: number): Bounds;
}
interface Reader {
  query(table: string): {
    withIndex(
      name: string,
      range: (q: Bounds) => Bounds,
    ): {
      collect(): EmberRowDoc[];
      order(direction: "asc"): { take(limit: number): EmberRowDoc[] };
    };
  };
}

// The first missing field is the durable cursor. An interrupted batch commits all its patches or none.
export function unindexed(db: unknown, limit: number) {
  return (db as Reader)
    .query("follow_ups")
    .withIndex("by_incident", (q) => q.eq("incident", undefined))
    .order("asc")
    .take(limit);
}

export function workspaceStore(db: EmberRowsReader, tables: ReadonlySet<string>) {
  const store = createEmberStore<BrigadeTables>(db, tables, project);
  const index = (name: string, range: (q: Bounds) => Bounds) =>
    (db as unknown as Reader).query("follow_ups").withIndex(name, range).collect();
  function followUps(scope: FollowUpScope) {
    if (unindexed(db, 1).length) return undefined;
    const docs =
      "incidentId" in scope
        ? index("by_incident", (q) => q.eq("incident", scope.incidentId))
        : index("by_queue", (q) => {
            const open = q.eq("state", "open");
            return scope.ownerId === undefined ? open : open.eq("owner", scope.ownerId);
          });
    if ("ownerId" in scope && scope.since !== undefined) {
      const { ownerId, since } = scope;
      docs.push(...index("by_completed", (q) => q.eq("owner", ownerId).gte("completed", since)));
    }
    return docs
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((doc) => JSON.parse(doc.data) as FollowUpRow);
  }
  return { ...store, followUps };
}
