// A workspace's data export on its Ember shard (RFC 0014 "Export", RFC 0016 "Parity"): `WorkspaceDO.buildExport` and
// `recordExport`. The file is read in several transactions, since each Ember transaction reads a bounded number of
// rows: `start` checks the caller, takes a slot of the hourly limit (`export.reserve`) and answers the file's opening
// and its incidents' ids; `entries` answers their entries, a batch at a time, as they are then (the DO's build is
// consistent per incident too, never one snapshot). The Worker joins the parts and streams them into R2
// (src/ember-exports.ts), then `record` lists the export and emits its event.

import { internalMutationGeneric, v, type MutationCtx } from "@freecorps/ember-server";
import {
  allows,
  exportHead,
  exportIncidents,
  followUpRows,
  prefixRange,
  MAX_EXPORT_INCIDENTS,
  selectExportRange,
  isRole,
  type Actor,
  type ExportScope,
} from "@freecorps/brigade-schema";
import { emberWorkspace } from "./shard-facade.ts";
import { indexBatch } from "./ticks.ts";

const ws = { workspaceId: v.string() };

function authorized(
  c: MutationCtx,
  input: { workspaceId: string; actor: Actor },
):
  | { ok: true; shard: ReturnType<typeof emberWorkspace>["shard"]; acting: Actor }
  | { ok: false; code: string } {
  const { shard } = emberWorkspace(c);
  if (shard.workspace() !== input.workspaceId) return { ok: false, code: "not_found" };
  const acting = shard.currentActor(input.actor, c.now);
  if (!acting) return { ok: false, code: "unauthenticated" };
  if (shard.gone(acting.by ?? acting.id, c.now)) return { ok: false, code: "not_a_member" };
  if (!isRole(acting.role) || !allows(acting, "data:export")) {
    return { ok: false, code: "forbidden" };
  }

  return { ok: true, shard, acting };
}

const PAGE = 512;

/** IDs are client generated. Filter by declaration time and sort globally in the Worker. */
export const range = internalMutationGeneric({
  args: { ...ws, actor: v.unsafeAny(), scope: v.unsafeAny(), after: v.string() },
  handler(ctx, input: { workspaceId: string; actor: Actor; scope: ExportScope; after: string }) {
    const access = authorized(ctx as MutationCtx, input);
    if (!access.ok) return access;
    if (input.scope.kind !== "range") throw new Error("Expected a date range");
    const rows = access.shard.store.rangeAscending(
      "incidents",
      input.after ? input.after + "\0" : "",
      "~",
      PAGE,
    );
    const matches = selectExportRange(rows, input.scope).map(({ id, declaredAt }) => ({
      id,
      declaredAt,
    }));
    return { ok: true, matches, after: rows.length === PAGE ? rows.at(-1)!.id : null };
  },
});

function memberPage(shard: ReturnType<typeof emberWorkspace>["shard"], after: string) {
  const rows = shard.store.rangeAscending("members", after ? after + "\0" : "", "~", PAGE);
  return {
    members: rows.map(({ id, name }) => ({ id, name })),
    after: rows.length === PAGE ? rows.at(-1)!.id : null,
  };
}

export const members = internalMutationGeneric({
  args: { ...ws, actor: v.unsafeAny(), after: v.string() },
  handler(ctx, input: { workspaceId: string; actor: Actor; after: string }) {
    const access = authorized(ctx as MutationCtx, input);
    if (!access.ok) return access;
    return { ok: true as const, ...memberPage(access.shard, input.after) };
  },
});

/** Reserve once, after the Worker has collected the bounded date selection. */
export const start = internalMutationGeneric({
  args: {
    ...ws,
    actor: v.unsafeAny(),
    scope: v.unsafeAny(),
    id: v.string(),
    selected: v.optional(v.array(v.string())),
  },
  handler: (
    ctx,
    input: {
      workspaceId: string;
      actor: Actor;
      scope: ExportScope;
      id: string;
      selected?: string[];
    },
  ) => {
    const c = ctx as MutationCtx;
    const access = authorized(c, input);
    if (!access.ok) return access;
    const { shard, acting } = access;
    const incidentIds =
      input.scope.kind === "range"
        ? input.selected
        : exportIncidents(shard.store, input.scope)?.map((row) => row.id);
    if (!incidentIds) return { ok: false as const, code: "not_found" };
    if (incidentIds.length > MAX_EXPORT_INCIDENTS)
      return { ok: false as const, code: "limit_reached" };
    const { result } = shard.mutate({
      clientId: "api",
      mutationId: input.id,
      actor: acting,
      name: "export.reserve",
      args: { id: input.id },
      now: c.now,
      internal: true,
    });
    shard.check();
    if (!result.ok) {
      const code = result.error.code;
      return { ok: false as const, code: code === "limit_reached" ? "rate_limited" : code };
    }
    const { members, after } = memberPage(shard, "");
    return {
      ok: true as const,
      incidentIds,
      after,
      header: exportHead(shard.store, input.scope, c.now, members),
    };
  },
});

type Cursor = { after: string; seq: number; edits: number };

/** An answer over 4 MiB fails (Ember 0.12). A row's text is at most `UPDATE_BODY_MAX` units, 3 bytes each. */
const TIMELINE_PAGE = 256;

/** Read the incident and its related rows together on the last page, after checking the timeline. */
export const entries = internalMutationGeneric({
  args: { ...ws, actor: v.unsafeAny(), id: v.string(), cursor: v.optional(v.unsafeAny()) },
  handler(ctx, input: { workspaceId: string; actor: Actor; id: string; cursor?: Cursor }) {
    const c = ctx as MutationCtx;
    const access = authorized(c, input);
    if (!access.ok) return access;
    const { store } = access.shard;
    const { id, cursor } = input;
    const incident = store.get("incidents", id);
    if (!incident) return { ok: true as const, kind: "missing" as const };
    const [row] = c.sql.exec("select value from shard_meta where key = 'timeline_edits'") as {
      value: number;
    }[];
    const edits = row?.value ?? 0;
    const seq = incident.timelineSeq ?? 0;
    if (cursor && (cursor.seq !== seq || cursor.edits !== edits))
      return { ok: true as const, kind: "changed" as const };
    if (indexBatch(c, "follow_ups").more) return { ok: true as const, kind: "indexing" as const };
    const { from, to } = prefixRange(id + ":");
    const rows = store.rangeAscending(
      "timeline",
      cursor ? cursor.after + "\0" : from,
      to,
      TIMELINE_PAGE,
    );
    const timeline = rows.filter((entry) => entry.incidentId === id);
    if (rows.length === TIMELINE_PAGE)
      return {
        ok: true as const,
        kind: "more" as const,
        timeline,
        cursor: { after: rows.at(-1)!.id, seq, edits },
      };
    return {
      ok: true as const,
      kind: "done" as const,
      timeline,
      incident,
      followUps: followUpRows(store, { incidentId: id }),
      postmortem: store.get("postmortems", id) ?? null,
      published: store.get("status_incidents", id) ?? null,
    };
  },
});

export type ExportPage = NonNullable<typeof entries.__returns>;
export type ExportStart = NonNullable<typeof start.__returns>;
export type MemberPage = NonNullable<typeof members.__returns>;

/** Records an export the Worker wrote to R2 (`export.record`, as the member): listed, and its event. */
export const record = internalMutationGeneric({
  args: { ...ws, actor: v.unsafeAny(), args: v.unsafeAny() },
  handler: (
    ctx,
    input: {
      workspaceId: string;
      actor: Actor;
      args: { id: string; scope: ExportScope; incidents: number; bytes: number };
    },
  ): { ok: boolean; code?: string } => {
    const c = ctx as MutationCtx;
    const access = authorized(c, input);
    if (!access.ok) return access;
    const { shard, acting } = access;
    const { result } = shard.mutate({
      clientId: "api",
      mutationId: input.args.id,
      actor: acting,
      name: "export.record",
      args: input.args,
      now: c.now,
      internal: true,
    });
    shard.check();
    return result.ok ? { ok: true } : { ok: false, code: result.error.code };
  },
});
