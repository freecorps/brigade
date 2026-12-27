// Uptime bars on the public status page (RFC 0012 "Uptime"): a component linked to monitors shows 90 daily buckets,
// computed in the shard from its monitors' alerts. An alert is the monitor's own verdict that the target is down
// (after `CONSECUTIVE_CHECKS` alike results, RFC 0007), so a day's downtime is the time any linked monitor had an alert
// firing while watching. Recorded pauses remove coverage only for the affected monitor. Pure: the snapshot calls it with the shard's rows and the time it is built.

import type { AlertRow, MaintenanceRow, MonitorRow } from "./tables.ts";

/** Days a bar covers, today included. */
export const UPTIME_DAYS = 90;
/** Monitors one component may be linked to. */
export const MAX_COMPONENT_MONITORS = 5;
/** A day with at least this much downtime is `down`; less (but some) is `degraded`. */
export const UPTIME_DOWN_MS = 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One day of a bar: `none` when no linked monitor was watching (not yet, or paused). */
export const UPTIME_STATES = ["up", "degraded", "down", "none"] as const;
export type UptimeState = (typeof UPTIME_STATES)[number];

/** One day, in UTC: its date (`YYYY-MM-DD`), its state and the minutes of downtime it had. */
export type UptimeDay = {
  date: string;
  state: UptimeState;
  down: number;
  maintenance?: boolean;
  incomplete?: boolean;
};

/**
 * A component's bar: oldest day first, and the share of the watched time that was up over all of them, in percent
 * with two decimals, rounded down so 99.999 never shows as 100 (null when nothing was watched).
 */
export type Uptime = { percent: number | null; days: UptimeDay[] };

type Interval = [number, number];

/** Merges overlapping intervals (two monitors down at once count once). */
function union(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const merged: Interval[] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** The parts of `a` that are also in `b`; both merged (`union`). */
function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [a0, a1] of a) {
    for (const [b0, b1] of b) {
      const from = Math.max(a0, b0);
      const to = Math.min(a1, b1);
      if (to > from) out.push([from, to]);
    }
  }
  return out;
}

const overlap = (intervals: readonly Interval[], from: number, to: number) =>
  intervals.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);

export type WatchedMonitor = Pick<
  MonitorRow,
  "id" | "createdAt" | "paused" | "pausedAt" | "pauses" | "pauseHistoryFrom"
>;

function coverage(monitor: WatchedMonitor, now: number): Interval[] {
  const until = monitor.paused && monitor.pausedAt !== null ? monitor.pausedAt : now;
  const periods: Interval[] = [];
  let cursor = monitor.createdAt;
  for (const [start, end] of monitor.pauses ?? []) {
    if (start > cursor) periods.push([cursor, Math.min(start, until)]);
    cursor = Math.max(cursor, end);
  }
  if (cursor < until) periods.push([cursor, until]);
  return periods;
}

/** Intersect each monitor's outages with its own coverage before merging monitors.
 * Maintenance annotates the day without changing the measured percentage. */
export function uptime(
  monitorIds: readonly string[],
  monitors: readonly WatchedMonitor[],
  alerts: readonly Pick<AlertRow, "monitorId" | "firedAt" | "resolvedAt">[],
  now: number,
  windows: readonly Pick<MaintenanceRow, "startsAt" | "endsAt">[] = [],
): Uptime {
  const linked = monitors.filter((monitor) => monitorIds.includes(monitor.id));
  const periods: Interval[] = [];
  const outages: Interval[] = [];
  const uncertain: Interval[] = [];
  for (const monitor of linked) {
    const watching = coverage(monitor, now);
    periods.push(...watching);
    uncertain.push([monitor.createdAt, monitor.pauseHistoryFrom ?? now]);
    const fired = alerts
      .filter((alert) => alert.monitorId === monitor.id)
      .map((alert): Interval => [alert.firedAt, alert.resolvedAt ?? now]);
    outages.push(...intersect(union(fired), watching));
  }
  const watching = union(periods);
  const down = union(outages);
  const planned = union(windows.map((row) => [row.startsAt, row.endsAt]));
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const days: UptimeDay[] = [];
  let watched = 0;
  let lost = 0;
  for (let index = UPTIME_DAYS - 1; index >= 0; index--) {
    const start = today - index * DAY_MS;
    const end = Math.min(start + DAY_MS, now);
    const date = new Date(start).toISOString().slice(0, 10);
    const markers = {
      ...(overlap(planned, start, end) > 0 && { maintenance: true }),
      ...(overlap(uncertain, start, end) > 0 && { incomplete: true }),
    };
    const span = overlap(watching, start, end);
    if (span === 0) {
      days.push({ ...markers, date, state: "none", down: 0 });
      continue;
    }
    const ms = overlap(down, start, end);
    watched += span;
    lost += ms;
    const state: UptimeState = ms === 0 ? "up" : ms >= UPTIME_DOWN_MS ? "down" : "degraded";
    days.push({ ...markers, date, state, down: Math.ceil(ms / 60_000) });
  }
  const percent = watched > 0 ? Math.floor(((watched - lost) / watched) * 10_000) / 100 : null;
  return { percent, days };
}

/** Whether any of `monitorIds` has an alert firing now: its bar moves while the page stands still. */
export function uptimeMoving(
  monitorIds: ReadonlySet<string>,
  alerts: readonly Pick<AlertRow, "monitorId" | "resolvedAt">[],
): boolean {
  return alerts.some((alert) => alert.resolvedAt === null && monitorIds.has(alert.monitorId));
}
