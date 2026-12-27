import type { MutationCtx } from "@freecorps/ember-server";
import {
  EMBER_ROW_INDEX,
  STATUS_HISTORY_DAYS,
  STATUS_HISTORY_MAX,
  STATUS_PAGE_ID,
  renderStatusSnapshot,
  UPTIME_DAYS,
  uptimeMoving,
  type BrigadeTables,
  type StatusIncidentRow,
} from "@freecorps/brigade-schema";
import { unindexed } from "./indexes.ts";
import type { EmberShard } from "./shard-facade.ts";

const PAGE = 256;
const DAY = 86_400_000;
type History = "alerts" | "status_incidents" | "status_maintenance";
type Cursor = { index: string; cursor: string | null };
type More = Partial<Record<History, Cursor>>;

// Keep the same index across pages even if the legacy backfill finishes mid-read.
function first(c: MutationCtx, table: History): Cursor {
  const byId = table === "status_maintenance" || unindexed(c.db, 1, table).length > 0;
  return { index: byId ? EMBER_ROW_INDEX : "by_time", cursor: null };
}

function read<T extends History>(
  c: MutationCtx,
  table: T,
  from: Cursor | undefined,
  since: number,
  more: More,
): BrigadeTables[T][] {
  if (!from) return [];
  const query = c.db.query(table);
  const indexed =
    from.index === "by_time"
      ? query.withIndex("by_time", (q) => q.gte("at", since))
      : query.withIndex(EMBER_ROW_INDEX);
  const result = indexed.paginate({ numItems: PAGE, cursor: from.cursor });
  if (!result.isDone) more[table] = { index: from.index, cursor: result.continueCursor };
  return result.page.map((doc) => JSON.parse(String(doc.data)) as BrigadeTables[T]);
}

// An overflow only needs an earlier refresh. Never walk all firing alerts to arm a tick.
export function mayBeMoving(c: MutationCtx, linked: ReadonlySet<string>) {
  const more: More = {};
  const rows = read(c, "alerts", first(c, "alerts"), Number.MAX_SAFE_INTEGER, more);
  return !!more.alerts || uptimeMoving(linked, rows);
}

export function historyPage(c: MutationCtx, now: number, from: More) {
  const more: More = {};
  const since = (Math.floor(now / DAY) - UPTIME_DAYS + 1) * DAY;
  const alerts = read(c, "alerts", from.alerts, since, more)
    .filter((row) => row.resolvedAt === null || row.resolvedAt >= since)
    .map(({ monitorId, firedAt, resolvedAt }) => ({ monitorId, firedAt, resolvedAt }));
  const cutoff = now - STATUS_HISTORY_DAYS * DAY;
  const incidents = read(c, "status_incidents", from.status_incidents, cutoff, more).filter(
    (row) => row.status !== "resolved" || (row.resolvedAt ?? 0) >= cutoff,
  );
  const windows = read(c, "status_maintenance", from.status_maintenance, 0, more);
  return { alerts, incidents, windows, more };
}

export function beginSnapshot(c: MutationCtx, shard: EmberShard) {
  const page = shard.store.get("status_page", STATUS_PAGE_ID);
  if (!page?.enabled) return null;
  const components = shard.store.scan("status_components");
  const linked = new Set(components.flatMap((component) => component.monitorIds ?? []));
  const monitors = Array.from(linked).flatMap((id) => {
    const row = shard.store.get("monitors", id);
    if (!row) return [];
    const { createdAt, paused, pausedAt, status, pauses, pauseHistoryFrom } = row;
    return [
      {
        id,
        createdAt,
        paused,
        pausedAt,
        status,
        ...(pauses && { pauses }),
        ...(pauseHistoryFrom !== undefined && { pauseHistoryFrom }),
      },
    ];
  });
  const history = historyPage(c, c.now, {
    status_incidents: first(c, "status_incidents"),
    status_maintenance: first(c, "status_maintenance"),
    ...(linked.size && { alerts: first(c, "alerts") }),
  });
  return { page, components, monitors, ...history };
}

export type Snapshot = NonNullable<ReturnType<typeof beginSnapshot>>;

// statusSnapshot sorts by resolution time, breaking ties in store (id) order.
function recent(rows: StatusIncidentRow[]) {
  return rows
    .filter((row) => row.status === "resolved")
    .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0) || (a.id < b.id ? -1 : 1))
    .slice(0, STATUS_HISTORY_MAX);
}

export function appendHistory(snapshot: Snapshot, next: ReturnType<typeof historyPage>) {
  snapshot.alerts.push(...next.alerts);
  snapshot.windows.push(...next.windows);
  const all = snapshot.incidents.concat(next.incidents);
  snapshot.incidents = all.filter((row) => row.status !== "resolved").concat(recent(all));
  snapshot.more = next.more;
}

export function renderSnapshot(snapshot: Snapshot, now: number) {
  // Restore store order for ties in the public history and active list.
  snapshot.incidents.sort((a, b) => (a.id < b.id ? -1 : 1));
  return renderStatusSnapshot(snapshot, now);
}
