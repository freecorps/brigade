// The public status page (RFC 0012): one page per workspace, its components, and what responders chose to publish
// about an incident. The workspace shard is the authority; the public reads a sanitized snapshot the shard pushes
// (`statusSnapshot`, apps/api src/status-page.ts), never the shard itself. Nothing internal reaches the snapshot:
// no member, no internal title, no timeline entry; only what was written for the public.

import {
  defineMutation,
  fail,
  ok,
  type DomainEvent,
  type MutationResult,
  type MutationStore,
} from "./mutation.ts";
import { defineQuery } from "./query.ts";
import type {
  AlertRow,
  BrigadeTables,
  IncidentRow,
  MaintenanceRow,
  MonitorRow,
  StatusComponentRow,
  StatusIncidentRow,
  StatusPageRow,
} from "./tables.ts";
import { appendTimeline } from "./timeline.ts";
import { MAX_INCIDENT_SERVICES, UPDATE_BODY_MAX } from "./incidents.ts";
import { v, type Validator } from "./validate.ts";
import {
  MAX_COMPONENT_MONITORS,
  UPTIME_DAYS,
  uptime,
  type Uptime,
  type WatchedMonitor,
} from "./uptime.ts";

/** The one row of `status_page`: a workspace has at most one page. */
export const STATUS_PAGE_ID = "status_page";

/** Languages a page can be written in (RFC 0008); chosen per page, not per visitor. */
export const STATUS_LOCALES = ["en", "pt-BR"] as const;
export type StatusLocale = (typeof STATUS_LOCALES)[number];

/** A component's status, best first. An incident's `impact` uses the same scale (`operational`: no impact). */
export const COMPONENT_STATUSES = [
  "operational",
  "degraded",
  "partial_outage",
  "major_outage",
] as const;
export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

/** Where a published incident stands, as the public reads it; separate from the incident's own status. */
export const PUBLIC_STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type PublicStatus = (typeof PUBLIC_STATUSES)[number];

export const STATUS_PAGE_TITLE_MAX = 80;
export const COMPONENT_NAME_MAX = 80;
export const COMPONENT_GROUP_MAX = 80;
export const PUBLIC_TITLE_MAX = 200;
export const MAX_COMPONENTS = 50;
/** Services a component stands for (`statusComponent.linkServices`): as many as an incident names. */
export const MAX_COMPONENT_SERVICES = MAX_INCIDENT_SERVICES;
/** Published updates kept per incident; a 51st is `limit_reached`. */
export const MAX_PUBLIC_UPDATES = 50;
/** How far back the page lists resolved incidents. */
export const STATUS_HISTORY_DAYS = 90;
/** At most this many resolved incidents in the snapshot, newest first, however many the 90 days hold. */
export const STATUS_HISTORY_MAX = 50;
/**
 * The snapshot's shape; bumped when a reader would misread a newer one. 2 added uptime bars, maintenance windows and
 * the `maintenance` component status; a reader of 2 still renders a 1. A page that uses none of them is still written
 * as a 1, so a Worker rolled back to a reader of 1 keeps serving it.
 */
export const STATUS_SNAPSHOT_VERSION = 2;
/** Upcoming maintenance windows in the snapshot, soonest first. */
export const STATUS_UPCOMING_MAX = 10;

/**
 * A page's address under `/status/`: 3 to 40 lowercase letters, digits and single hyphens, starting and ending
 * with a letter or digit. Unique across the instance (D1's `status_slug`, apps/api migrations/0008).
 */
export const STATUS_SLUG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,39}$/;

export const statusSlug: Validator<string> = (input, path = "") =>
  typeof input === "string" && STATUS_SLUG.test(input)
    ? { ok: true, value: input }
    : {
        ok: false,
        issues: [{ path, message: "Expected 3 to 40 lowercase letters, digits and hyphens" }],
      };

/** Whether `value` is a slug the page accepts, for the form's own check. */
export function isStatusSlug(value: string): boolean {
  return STATUS_SLUG.test(value);
}

/**
 * The page's order (`statusComponent.reorder`): by position, components from before reordering (none) first, then
 * oldest first, ids breaking ties. Groups are listed in the order their first component comes, ungrouped first.
 */
export const componentOrder = (
  a: Pick<StatusComponentRow, "id" | "position" | "createdAt">,
  b: Pick<StatusComponentRow, "id" | "position" | "createdAt">,
) =>
  (a.position ?? -1) - (b.position ?? -1) ||
  a.createdAt - b.createdAt ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * What a subscriber follows a component or a group by (RFC 0012 "Following components"): `c-` and 16 hex digits of a
 * hash of the component's id, or `g-` and a hash of the group's name. It is in the snapshot and the public form, so it
 * is not the id; a renamed component keeps its key, a renamed group gets a new one. Not a secret, only not an id.
 */
export function statusFollowKey(kind: "c" | "g", value: string): string {
  // Two 32-bit FNV-1a passes with different offsets: 64 bits, so 50 components and their groups never collide.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  const text = `${kind}:${value}`;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x01000193) ^ (b >>> 15);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `${kind}-${hex(a)}${hex(b)}`;
}

/** A follow key as `statusFollowKey` writes them. */
export const STATUS_FOLLOW_KEY = /^[cg]-[0-9a-f]{16}$/;

/**
 * Who hears of something touching `componentIds` (those still on the page): null for everyone (it touches no
 * component), else the keys that match it (each component's and its group's) and every key the page has now, so a
 * subscriber none of whose keys is on the page any more still hears of everything.
 */
export function statusAudience(
  components: readonly Pick<StatusComponentRow, "id" | "group">[],
  componentIds: readonly string[],
): { affected: string[]; known: string[] } | null {
  const keysOf = (component: Pick<StatusComponentRow, "id" | "group">) =>
    component.group === null
      ? [statusFollowKey("c", component.id)]
      : [statusFollowKey("c", component.id), statusFollowKey("g", component.group)];
  const touched = components.filter((component) => componentIds.includes(component.id));
  if (touched.length === 0) return null;
  return {
    affected: [...new Set(touched.flatMap(keysOf))],
    known: [...new Set(components.flatMap(keysOf))],
  };
}

/** The worse of two statuses. */
export function worseStatus(a: ComponentStatus, b: ComponentStatus): ComponentStatus {
  return COMPONENT_STATUSES.indexOf(a) >= COMPONENT_STATUSES.indexOf(b) ? a : b;
}

/**
 * What a named group shows in its header (RFC 0012 "The public page"): the worst of what its components show.
 * "Under maintenance" only while none of them shows anything worse, as for a component and the page's banner, so
 * planned work never hides a real outage and never reads as one.
 */
export function groupStatus(shown: readonly SnapshotComponentStatus[]): SnapshotComponentStatus {
  let worst: ComponentStatus = "operational";
  let maintenance = false;
  for (const status of shown) {
    if (status === "maintenance") maintenance = true;
    else worst = worseStatus(worst, status);
  }
  return worst === "operational" && maintenance ? "maintenance" : worst;
}

/**
 * What a component's linked monitors say about it when it follows them (`followMonitors`, RFC 0012 "Status from
 * monitors"): of its monitors that still exist and are not paused, all down is `major_outage`, some `partial_outage`.
 * Null when it does not follow them, none is considered or none is down. Down is the monitor's own verdict
 * (`status`, after its consecutive checks, RFC 0007); `pending` and `unknown` are not down.
 */
export function monitorsStatus(
  component: Pick<StatusComponentRow, "monitorIds" | "followMonitors">,
  monitors: readonly Pick<MonitorRow, "id" | "paused" | "status">[],
): ComponentStatus | null {
  if (component.followMonitors !== true) return null;
  const ids = component.monitorIds ?? [];
  const considered = monitors.filter((monitor) => ids.includes(monitor.id) && !monitor.paused);
  const down = considered.filter((monitor) => monitor.status === "down").length;
  if (down === 0) return null;
  return down === considered.length ? "major_outage" : "partial_outage";
}

/**
 * Where `monitor` stands for a component that follows it (`monitorsStatus`): not counted (gone or paused), counted and
 * down, or counted and not down. A change between any two moves the component's status (a paused monitor that was
 * up still shrinks the monitors a partial outage is judged against), so the page is pushed again; a change within one
 * (up to pending, a routine report) moves nothing.
 */
export const followedState = (
  monitor: Pick<MonitorRow, "paused" | "status"> | undefined,
): "uncounted" | "down" | "counted" =>
  monitor === undefined || monitor.paused
    ? "uncounted"
    : monitor.status === "down"
      ? "down"
      : "counted";

/**
 * What the public sees for a component: the worst of its own status (set by hand), the impact of every published
 * incident on it that is not resolved and, when it follows them, its linked monitors (`monitorsStatus`). While a
 * maintenance window touching it is under way (`maintenance`), its monitors count for nothing: the window is why they
 * are down, and a planned outage says so itself (`statusSnapshot`).
 */
export function componentStatus(
  component: Pick<StatusComponentRow, "id" | "status" | "monitorIds" | "followMonitors">,
  incidents: readonly Pick<StatusIncidentRow, "status" | "impact" | "componentIds">[],
  monitors: readonly Pick<MonitorRow, "id" | "paused" | "status">[] = [],
  maintenance = false,
): ComponentStatus {
  let status = component.status;
  for (const incident of incidents) {
    if (incident.status !== "resolved" && incident.componentIds.includes(component.id)) {
      status = worseStatus(status, incident.impact);
    }
  }
  const fromMonitors = maintenance ? null : monitorsStatus(component, monitors);
  return fromMonitors ? worseStatus(status, fromMonitors) : status;
}

/**
 * What the public page shows for one component (`status`) and the status it counts towards the page's overall one
 * (`derived`, `componentStatus`), given the windows under way (`phase` `in_progress`). The snapshot and the dashboard's
 * components list both read it, so the list shows what the public sees.
 */
export function shownStatus(
  component: Pick<StatusComponentRow, "id" | "status" | "monitorIds" | "followMonitors">,
  incidents: readonly Pick<StatusIncidentRow, "status" | "impact" | "componentIds">[],
  monitors: readonly Pick<MonitorRow, "id" | "paused" | "status">[],
  inProgress: readonly Pick<MaintenanceRow, "componentIds" | "outage">[],
): { derived: ComponentStatus; status: SnapshotComponentStatus } {
  const touching = inProgress.filter((row) => row.componentIds.includes(component.id));
  // Its monitors count unless a window under way explains them (`componentStatus`).
  const derived = componentStatus(component, incidents, monitors, touching.length > 0);
  // A planned outage takes its components down while it runs (decided, Q23); the page's overall status stays the
  // team's and the incidents', as for any maintenance, so the banner says maintenance rather than an outage.
  const status: SnapshotComponentStatus = touching.some((row) => row.outage === true)
    ? worseStatus(derived, "major_outage")
    : derived === "operational" && touching.length > 0
      ? "maintenance"
      : derived;
  return { derived, status };
}

export type StatusPageConfigured = DomainEvent<
  "status_page.configured",
  Pick<StatusPageRow, "slug" | "title" | "locale" | "enabled"> & { previousSlug: string | null }
>;

const pageTitle = v.string({ min: 1, max: STATUS_PAGE_TITLE_MAX });

/** The page's settings as `PUT /workspaces/:id/status-page` takes them; the API validates with it first. */
export const statusPageArgs = v.object({
  slug: statusSlug,
  title: pageTitle,
  locale: v.picklist(STATUS_LOCALES),
  enabled: v.boolean(),
});

/**
 * Server only: sets up or changes the page (owners and admins, `status:manage`). Run by the shard once the API
 * Worker's route has claimed the slug in D1 (RFC 0012 "Addresses"), never from a socket, since a slug is unique
 * across workspaces and a socket's mutation cannot wait on D1. A slug given up is recorded (`status_retired`) in the
 * same transaction, so the shard deletes its snapshot and only then lets D1 release it. No change is a `conflict`.
 */
export const configureStatusPage = defineMutation({
  name: "statusPage.configure",
  args: statusPageArgs,
  permission: "status:manage",
  apply(store, args, ctx) {
    const current = store.get("status_page", STATUS_PAGE_ID);
    if (
      current &&
      current.slug === args.slug &&
      current.title === args.title &&
      current.locale === args.locale &&
      current.enabled === args.enabled
    ) {
      return fail("conflict", "Status page settings are unchanged");
    }
    // The API claimed the slug in D1 before a public save (RFC 0012 "Addresses"); a draft keeps what it held.
    const held = current?.slug === args.slug && current.claimed !== false;
    // A slug it gave up moments ago and has not released yet is still this workspace's in D1 (and maybe KV): taken
    // back, even as a draft, it is held, so it is retired (and cleared from KV) when the page moves on again.
    const reclaimed = ctx.server && store.get("status_retired", args.slug) !== undefined;
    const row: StatusPageRow = {
      id: STATUS_PAGE_ID,
      ...args,
      claimed: args.enabled || held || reclaimed,
      updatedAt: ctx.now,
      updatedBy: ctx.actor.id,
    };
    if (current) store.update("status_page", STATUS_PAGE_ID, row);
    else store.insert("status_page", row);
    const previousSlug = current && current.slug !== args.slug ? current.slug : null;
    if (ctx.server) {
      // Only a slug this workspace held: a draft's was never in D1 nor KV, and may be another page's by now.
      if (
        previousSlug &&
        current?.claimed !== false &&
        !store.get("status_retired", previousSlug)
      ) {
        store.insert("status_retired", { id: previousSlug, at: ctx.now });
      }
      // Taken back before the shard got round to releasing it: still this workspace's in D1.
      if (store.get("status_retired", args.slug)) store.delete("status_retired", args.slug);
    }
    const event: StatusPageConfigured = {
      type: "status_page.configured",
      subject: STATUS_PAGE_ID,
      data: { ...args, previousSlug },
    };
    return ok(event);
  },
});

export type StatusComponentCreated = DomainEvent<
  "status_component.created",
  Pick<StatusComponentRow, "id" | "name" | "group" | "status">
>;
export type StatusComponentUpdated = DomainEvent<
  "status_component.updated",
  Pick<StatusComponentRow, "id" | "name" | "group" | "status"> & { followMonitors: boolean }
>;
export type StatusComponentDeleted = DomainEvent<
  "status_component.deleted",
  { id: string; incidents: number }
>;

const componentId = v.id("cmp");
const componentName = v.string({ min: 1, max: COMPONENT_NAME_MAX });
const componentGroup = v.nullable(v.string({ min: 1, max: COMPONENT_GROUP_MAX }));

/** A part of the service the public sees (API, Website), optionally in a group; owners and admins. */
export const createStatusComponent = defineMutation({
  name: "statusComponent.create",
  args: v.object({ id: componentId, name: componentName, group: componentGroup }),
  permission: "status:manage",
  apply(store, args, ctx) {
    if (store.get("status_components", args.id)) return fail("conflict", "Component exists");
    if (store.scan("status_components").length >= MAX_COMPONENTS) {
      return fail("limit_reached", `At most ${MAX_COMPONENTS} components per status page`);
    }
    // Last on the page: after every component, those placed by a reorder included.
    const last = Math.max(-1, ...store.scan("status_components").map((row) => row.position ?? -1));
    const row: StatusComponentRow = {
      ...args,
      status: "operational",
      position: last + 1,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    store.insert("status_components", row);
    const event: StatusComponentCreated = {
      type: "status_component.created",
      subject: row.id,
      data: { id: row.id, name: row.name, group: row.group, status: row.status },
    };
    return ok(event);
  },
});

/**
 * Renames or regroups a component, sets its own status by hand, or has it follow its linked monitors
 * (`followMonitors`, RFC 0012 "Status from monitors"; left out: unchanged); owners and admins.
 */
export const updateStatusComponent = defineMutation({
  name: "statusComponent.update",
  args: v.object({
    id: componentId,
    name: componentName,
    group: componentGroup,
    status: v.picklist(COMPONENT_STATUSES),
    followMonitors: v.omittable(v.boolean()),
  }),
  permission: "status:manage",
  apply(store, args, ctx) {
    const current = store.get("status_components", args.id);
    if (!current) return fail("not_found", "Component not found");
    const following = current.followMonitors === true;
    const followMonitors = args.followMonitors ?? following;
    if (
      current.name === args.name &&
      current.group === args.group &&
      current.status === args.status &&
      followMonitors === following
    ) {
      return fail("conflict", "Component is unchanged");
    }
    store.update("status_components", args.id, {
      name: args.name,
      group: args.group,
      status: args.status,
      // Written only once set, so a row that never followed its monitors stays as it was.
      ...(followMonitors !== following && { followMonitors }),
      updatedAt: ctx.now,
    });
    const event: StatusComponentUpdated = {
      type: "status_component.updated",
      subject: args.id,
      data: {
        id: args.id,
        name: args.name,
        group: args.group,
        status: args.status,
        followMonitors,
      },
    };
    return ok(event);
  },
});

/**
 * Deletes a component and takes it out of every published incident and maintenance window in the same transaction
 * (`incidents`: how many incidents named it), so nothing points at a component that is gone; owners and admins.
 */
export const deleteStatusComponent = defineMutation({
  name: "statusComponent.delete",
  args: v.object({ id: componentId }),
  permission: "status:manage",
  apply(store, args, ctx) {
    if (!store.get("status_components", args.id)) return fail("not_found", "Component not found");
    store.delete("status_components", args.id);
    let incidents = 0;
    for (const incident of store.scan("status_incidents")) {
      if (!incident.componentIds.includes(args.id)) continue;
      incidents++;
      store.update("status_incidents", incident.id, {
        componentIds: incident.componentIds.filter((id) => id !== args.id),
        updatedAt: ctx.now,
      });
    }
    for (const row of store.scan("status_maintenance")) {
      if (!row.componentIds.includes(args.id)) continue;
      store.update("status_maintenance", row.id, {
        componentIds: row.componentIds.filter((id) => id !== args.id),
        updatedAt: ctx.now,
      });
    }
    const event: StatusComponentDeleted = {
      type: "status_component.deleted",
      subject: args.id,
      data: { id: args.id, incidents },
    };
    return ok(event);
  },
});

export type StatusComponentMonitorsLinked = DomainEvent<
  "status_component.monitors_linked",
  { id: string; monitorIds: string[] }
>;

/**
 * Links a component to the monitors its uptime bar comes from (RFC 0012 "Uptime"); an empty list takes the bar off.
 * Owners and admins, like the rest of the components. Unchanged is a `conflict`.
 */
export const linkComponentMonitors = defineMutation({
  name: "statusComponent.linkMonitors",
  args: v.object({
    id: componentId,
    monitorIds: v.array(v.id("mon"), { max: MAX_COMPONENT_MONITORS, unique: true }),
  }),
  permission: "status:manage",
  apply(store, args, ctx) {
    const current = store.get("status_components", args.id);
    if (!current) return fail("not_found", "Component not found");
    const missing = args.monitorIds.findIndex((id: string) => !store.get("monitors", id));
    if (missing >= 0) {
      const message = "No such monitor";
      return fail("invalid_args", message, [{ path: `monitorIds[${missing}]`, message }]);
    }
    if ((current.monitorIds ?? []).join() === args.monitorIds.join()) {
      return fail("conflict", "The component's monitors are unchanged");
    }
    store.update("status_components", args.id, { monitorIds: args.monitorIds, updatedAt: ctx.now });
    const event: StatusComponentMonitorsLinked = {
      type: "status_component.monitors_linked",
      subject: args.id,
      data: args,
    };
    return ok(event);
  },
});

export type StatusComponentsReordered = DomainEvent<
  "status_component.reordered",
  { ids: string[] }
>;

/**
 * Sets the order the page lists components in (RFC 0012 "Order"): `ids` is every component, once, in its new order.
 * Groups follow their first component, the ungrouped ones still first. A list that misses a component or names one that
 * is gone (another member added or deleted one meanwhile) is `invalid_args`, so a stale order never drops anything;
 * the same order is a `conflict`. Owners and admins, like the rest of the components.
 */
export const reorderStatusComponents = defineMutation({
  name: "statusComponent.reorder",
  args: v.object({ ids: v.array(componentId, { max: MAX_COMPONENTS, unique: true }) }),
  permission: "status:manage",
  apply(store, args, ctx) {
    const rows = store.scan("status_components").sort(componentOrder);
    const missing = args.ids.findIndex((id: string) => !store.get("status_components", id));
    if (missing >= 0) {
      const message = "No such component";
      return fail("invalid_args", message, [{ path: `ids[${missing}]`, message }]);
    }
    if (args.ids.length !== rows.length) {
      const message = "Every component, once";
      return fail("invalid_args", message, [{ path: "ids", message }]);
    }
    if (rows.map((row) => row.id).join() === args.ids.join()) {
      return fail("conflict", "The order is unchanged");
    }
    args.ids.forEach((id: string, position: number) => {
      if (store.get("status_components", id)?.position === position) return;
      store.update("status_components", id, { position, updatedAt: ctx.now });
    });
    const event: StatusComponentsReordered = {
      type: "status_component.reordered",
      subject: STATUS_PAGE_ID,
      data: { ids: [...args.ids] },
    };
    return ok(event);
  },
});

export type StatusComponentServicesLinked = DomainEvent<
  "status_component.services_linked",
  { id: string; serviceIds: string[] }
>;

/**
 * Links a component to the services it stands for (RFC 0012 "Services", RFC 0003 "Service catalog"): an incident
 * naming one of them pre-selects the component when someone publishes to the page. Nothing is published by it. Owners
 * and admins (`status:manage`): what the public sees for a service is the page's call, not the catalog's. An empty
 * list unlinks; unchanged is a `conflict`. A deleted service stays in the list, skipped, as on incidents.
 */
export const linkComponentServices = defineMutation({
  name: "statusComponent.linkServices",
  args: v.object({
    id: componentId,
    serviceIds: v.array(v.id("svc"), { max: MAX_COMPONENT_SERVICES, unique: true }),
  }),
  permission: "status:manage",
  apply(store, args, ctx) {
    const current = store.get("status_components", args.id);
    if (!current) return fail("not_found", "Component not found");
    const missing = args.serviceIds.findIndex((id: string) => !store.get("services", id));
    if (missing >= 0) {
      const message = "Service not found";
      return fail("invalid_args", message, [{ path: `serviceIds[${missing}]`, message }]);
    }
    if ((current.serviceIds ?? []).join() === args.serviceIds.join()) {
      return fail("conflict", "The component's services are unchanged");
    }
    store.update("status_components", args.id, { serviceIds: args.serviceIds, updatedAt: ctx.now });
    const event: StatusComponentServicesLinked = {
      type: "status_component.services_linked",
      subject: args.id,
      data: args,
    };
    return ok(event);
  },
});

/**
 * The components an incident's services stand for, in the page's order: what the publish form starts with when nothing
 * about the incident is published yet. A suggestion only; publishing stays a person's choice.
 */
export function componentsForServices(
  components: readonly Pick<StatusComponentRow, "id" | "serviceIds">[],
  serviceIds: readonly string[],
): string[] {
  if (serviceIds.length === 0) return [];
  return components
    .filter((component) => (component.serviceIds ?? []).some((id) => serviceIds.includes(id)))
    .map((component) => component.id);
}

/** A published update, by its id (the incident's `status_published` entry, `<incident id>:<seq>`). */
const updateId = v.string({ min: 1, max: 64 });
const publicBody = v.string({ min: 1, max: UPDATE_BODY_MAX, multiline: true, joiners: true });

export type IncidentUpdatePublished = DomainEvent<
  "incident.update_published",
  Pick<StatusIncidentRow, "title" | "status" | "impact" | "componentIds"> & {
    entryId: string;
    body: string;
  }
>;

/**
 * Publishes an update about an incident to the status page (RFC 0012 "Publishing"): its own action, never a copy
 * of the internal timeline. The responder writes the public title, where it stands (`status`), its impact, the
 * components it touches and the text; each publish may change all of them, and `resolved` ends it on the page. The
 * timeline gets a `status_published` entry in the same transaction, so the team sees what the public was told.
 * Owners, admins and responders (`status:publish`): whoever runs the incident tells the public. The page must be set
 * up (enabled or not: a draft page can be filled before it goes live).
 */
export const publishIncidentUpdate = defineMutation({
  name: "incident.publishUpdate",
  args: v.object({
    id: v.id("inc"),
    title: v.string({ min: 1, max: PUBLIC_TITLE_MAX }),
    status: v.picklist(PUBLIC_STATUSES),
    impact: v.picklist(COMPONENT_STATUSES),
    componentIds: v.array(componentId, { max: MAX_COMPONENTS, unique: true }),
    body: publicBody,
  }),
  permission: "status:publish",
  apply(store, args, ctx) {
    if (!store.get("status_page", STATUS_PAGE_ID)) {
      return fail("not_found", "The status page is not set up");
    }
    const incident = store.get("incidents", args.id);
    if (!incident) return fail("not_found", "Incident not found");
    const missing = args.componentIds.findIndex(
      (id: string) => !store.get("status_components", id),
    );
    if (missing >= 0) {
      const message = "No such component";
      return fail("invalid_args", message, [{ path: `componentIds[${missing}]`, message }]);
    }
    const current = store.get("status_incidents", args.id);
    if (current && current.updates.length >= MAX_PUBLIC_UPDATES) {
      return fail("limit_reached", `At most ${MAX_PUBLIC_UPDATES} published updates per incident`);
    }
    store.update("incidents", args.id, { updatedAt: ctx.now });
    const entry = appendTimeline(
      store,
      incident,
      { kind: "status_published", status: args.status, body: args.body },
      ctx,
    );
    const update = { id: entry.id, at: ctx.now, status: args.status, body: args.body };
    const resolvedAt = args.status === "resolved" ? (current?.resolvedAt ?? ctx.now) : null;
    const fields = {
      title: args.title,
      status: args.status,
      impact: args.impact,
      componentIds: args.componentIds,
      resolvedAt,
      updatedAt: ctx.now,
    };
    if (current) {
      store.update("status_incidents", args.id, {
        ...fields,
        updates: [...current.updates, update],
      });
    } else {
      store.insert("status_incidents", {
        id: args.id,
        ...fields,
        updates: [update],
        publishedAt: ctx.now,
      });
    }
    const event: IncidentUpdatePublished = {
      type: "incident.update_published",
      subject: args.id,
      data: {
        entryId: entry.id,
        title: args.title,
        status: args.status,
        impact: args.impact,
        componentIds: args.componentIds,
        body: args.body,
      },
    };
    return ok(event);
  },
});

/** How a published incident was corrected (`incident.editPublishedUpdate`, `.removePublishedUpdate`, `.unpublish`). */
export const STATUS_CORRECTIONS = ["edited", "removed", "withdrawn"] as const;
export type StatusCorrection = (typeof STATUS_CORRECTIONS)[number];

export type PublishedUpdateEdited = DomainEvent<
  "incident.published_update_edited",
  { entryId: string; updateId: string; body: string }
>;
export type PublishedUpdateRemoved = DomainEvent<
  "incident.published_update_removed",
  { entryId: string; updateId: string }
>;
export type IncidentUnpublished = DomainEvent<
  "incident.unpublished",
  { entryId: string; title: string }
>;

/**
 * What every correction checks first: the incident, what the page says about it and, given an update id, that update.
 * A correction is a public act like a publish, so the same people make it (`status:publish`): whoever told the
 * public something wrong at 3 a.m. can take it back without waiting for an admin, and the timeline says who did.
 */
function published(
  store: MutationStore,
  id: string,
  update?: string,
):
  | { error: MutationResult }
  | { error?: undefined; incident: IncidentRow; row: StatusIncidentRow; index: number } {
  const incident = store.get("incidents", id);
  if (!incident) return { error: fail("not_found", "Incident not found") };
  const row = store.get("status_incidents", id);
  if (!row) return { error: fail("not_found", "Nothing about this incident is published") };
  if (update === undefined) return { incident, row, index: -1 };
  const index = row.updates.findIndex((candidate) => candidate.id === update);
  if (index < 0) {
    const message = "No such published update";
    return { error: fail("not_found", message, [{ path: "updateId", message }]) };
  }
  return { incident, row, index };
}

/**
 * Corrects the text of an update already on the status page (RFC 0012 "Corrections"): a typo, a detail that should
 * not have been public. Its time and status stay; the timeline gets a `status_corrected` entry with the new text, so
 * the team sees what the public reads now. Unchanged text is a `conflict`.
 */
export const editPublishedUpdate = defineMutation({
  name: "incident.editPublishedUpdate",
  args: v.object({ id: v.id("inc"), updateId, body: publicBody }),
  permission: "status:publish",
  apply(store, args, ctx) {
    const found = published(store, args.id, args.updateId);
    if (found.error) return found.error;
    const { incident, row, index } = found;
    if (row.updates[index]!.body === args.body) return fail("conflict", "The update is unchanged");
    store.update("incidents", args.id, { updatedAt: ctx.now });
    const entry = appendTimeline(
      store,
      incident,
      { kind: "status_corrected", change: "edited", body: args.body },
      ctx,
    );
    store.update("status_incidents", args.id, {
      updates: row.updates.map((update, at) =>
        at === index ? { ...update, body: args.body } : update,
      ),
      updatedAt: ctx.now,
    });
    const event: PublishedUpdateEdited = {
      type: "incident.published_update_edited",
      subject: args.id,
      data: { entryId: entry.id, updateId: args.updateId, body: args.body },
    };
    return ok(event);
  },
});

/**
 * Takes one update off the status page; the incident's public title, status and impact stay what the last publish
 * set (publish again to change them). The timeline's `status_corrected` entry keeps the text that came down. The only
 * update left cannot be removed (`invalid_args`): an incident on the page always says something, so the dashboard
 * offers taking the whole incident off instead (`incident.unpublish`).
 */
export const removePublishedUpdate = defineMutation({
  name: "incident.removePublishedUpdate",
  args: v.object({ id: v.id("inc"), updateId }),
  permission: "status:publish",
  apply(store, args, ctx) {
    const found = published(store, args.id, args.updateId);
    if (found.error) return found.error;
    const { incident, row, index } = found;
    if (row.updates.length === 1) {
      const message = "The only update left: take the incident off the page instead";
      return fail("invalid_args", message, [{ path: "updateId", message }]);
    }
    store.update("incidents", args.id, { updatedAt: ctx.now });
    const entry = appendTimeline(
      store,
      incident,
      { kind: "status_corrected", change: "removed", body: row.updates[index]!.body },
      ctx,
    );
    store.update("status_incidents", args.id, {
      updates: row.updates.filter((_update, at) => at !== index),
      updatedAt: ctx.now,
    });
    const event: PublishedUpdateRemoved = {
      type: "incident.published_update_removed",
      subject: args.id,
      data: { entryId: entry.id, updateId: args.updateId },
    };
    return ok(event);
  },
});

/**
 * Takes the incident off the status page entirely, with every update: as if it had never been published (a page
 * about the wrong incident, a false alarm). The timeline's `status_corrected` entry keeps the public title it had.
 * Publishing again later starts it afresh.
 */
export const unpublishIncident = defineMutation({
  name: "incident.unpublish",
  args: v.object({ id: v.id("inc") }),
  permission: "status:publish",
  apply(store, args, ctx) {
    const found = published(store, args.id);
    if (found.error) return found.error;
    const { incident, row } = found;
    store.update("incidents", args.id, { updatedAt: ctx.now });
    const entry = appendTimeline(
      store,
      incident,
      { kind: "status_corrected", change: "withdrawn", body: row.title },
      ctx,
    );
    store.delete("status_incidents", args.id);
    const event: IncidentUnpublished = {
      type: "incident.unpublished",
      subject: args.id,
      data: { entryId: entry.id, title: row.title },
    };
    return ok(event);
  },
});

/** The page's settings: none (not set up), or one row. */
export const statusPageConfig = defineQuery({
  name: "statusPage.config",
  args: v.object({}),
  permission: "status:read",
  table: "status_page",
  filter: () => true,
  sort: () => 0,
});

export const statusComponents = defineQuery({
  name: "statusComponents.all",
  args: v.object({}),
  permission: "status:read",
  table: "status_components",
  filter: () => true,
  sort: componentOrder,
});

/** The published incidents that are not resolved, which raise their components' status (`componentStatus`). */
export const openStatusIncidents = defineQuery({
  name: "statusIncidents.open",
  args: v.object({}),
  permission: "status:read",
  table: "status_incidents",
  filter: (row) => row.status !== "resolved",
});

/** What the status page says about one incident, if anything was published. */
export const statusIncidentById = defineQuery({
  name: "statusIncident.byId",
  args: v.object({ id: v.id("inc") }),
  permission: "status:read",
  table: "status_incidents",
  key: (args) => args.id,
  filter: (row, args) => row.id === args.id,
});

/** What a component shows: its status, or `maintenance` while a window touches it and nothing is worse. */
export type SnapshotComponentStatus = ComponentStatus | "maintenance";

/** The public's copy of a component: its name, what it shows and, when linked to monitors, its uptime bar. */
export type SnapshotComponent = {
  name: string;
  status: SnapshotComponentStatus;
  uptime?: Uptime;
  /** What the subscribe form follows it by (`statusFollowKey`). Absent from older snapshots. */
  key?: string;
};

/** A maintenance window as the public reads it. */
export type SnapshotMaintenance = {
  title: string;
  body: string;
  components: string[];
  startsAt: number;
  endsAt: number;
  /** When it was planned, and when anything the public reads about it last changed. Absent from older snapshots. */
  publishedAt?: number;
  updatedAt?: number;
  /** A planned outage: its components show `major_outage` while it runs. Absent when it is not one. */
  outage?: true;
};
export type SnapshotGroup = {
  name: string | null;
  components: SnapshotComponent[];
  /** A named group's follow key (`statusFollowKey`). Absent from older snapshots and from the ungrouped. */
  key?: string;
};
export type SnapshotIncident = {
  title: string;
  status: PublicStatus;
  impact: ComponentStatus;
  /** The names of the components it touches, as the page lists them. */
  components: string[];
  publishedAt: number;
  resolvedAt: number | null;
  /** Newest first. */
  updates: { at: number; status: PublicStatus; body: string }[];
  /**
   * When what the page says about it last changed: a publish, a correction, a component taken out. Absent from older
   * snapshots.
   */
  updatedAt?: number;
};

/**
 * The whole public page as JSON (RFC 0012 "The snapshot"): what the shard pushes to KV and the public route
 * renders. Everything in it was written for the public; no id, member or internal title is.
 */
export type StatusSnapshot = {
  /** 1 when the page uses nothing version 2 added, else `STATUS_SNAPSHOT_VERSION`. */
  v: 1 | typeof STATUS_SNAPSHOT_VERSION;
  title: string;
  locale: StatusLocale;
  /** When the shard built it. */
  generatedAt: number;
  /** The worst any component or open incident shows. */
  status: ComponentStatus;
  groups: SnapshotGroup[];
  /** Published incidents not yet resolved, most impact first, then newest. */
  active: SnapshotIncident[];
  /** Resolved within `STATUS_HISTORY_DAYS`, newest first, at most `STATUS_HISTORY_MAX`. */
  history: SnapshotIncident[];
  /** Windows under way, soonest end first. Absent from version 1. */
  maintenance?: SnapshotMaintenance[];
  /** Windows not started yet, soonest first, at most `STATUS_UPCOMING_MAX`. Absent from version 1. */
  upcoming?: SnapshotMaintenance[];
  /**
   * The workspace whose shard pushed it (apps/api src/status-page.ts), never rendered: a page at a custom domain is
   * served only when the snapshot under its slug is still that workspace's (RFC 0012 "Custom domains"). Absent from
   * snapshots pushed before custom domains.
   */
  workspaceId?: string;
};

type SnapshotStore = Pick<MutationStore, "get" | "scan"> & {
  timed?<T extends "alerts" | "status_incidents">(
    table: T,
    since: number,
  ): BrigadeTables[T][] | undefined;
};

/** Earlier resolved rows contribute to neither the bar nor the next refresh. */
export function statusAlerts(store: SnapshotStore, since: number) {
  return store.timed?.("alerts", since) ?? store.scan("alerts");
}

/** The page as the public may see it, or null when there is no page or it is not enabled. */
export function statusSnapshot(store: SnapshotStore, now: number): StatusSnapshot | null {
  const page = store.get("status_page", STATUS_PAGE_ID);
  if (!page?.enabled) return null;
  const day = 86_400_000;
  const since = now - STATUS_HISTORY_DAYS * day;
  const incidents = store.timed?.("status_incidents", since) ?? store.scan("status_incidents");
  const components = store.scan("status_components");
  const windows = store.scan("status_maintenance");
  const linked = components.some((component) => (component.monitorIds ?? []).length > 0);
  const monitors = linked ? store.scan("monitors") : [];
  const alerts = linked ? statusAlerts(store, (Math.floor(now / day) - UPTIME_DAYS + 1) * day) : [];
  return renderStatusSnapshot({ page, components, windows, incidents, monitors, alerts }, now);
}

/** Sanitizes a consistent set of rows, whether read in one transaction or in fenced pages. */
export function renderStatusSnapshot(
  rows: {
    page: StatusPageRow;
    components: StatusComponentRow[];
    windows: MaintenanceRow[];
    incidents: StatusIncidentRow[];
    monitors: (WatchedMonitor & Pick<MonitorRow, "status">)[];
    alerts: Pick<AlertRow, "monitorId" | "firedAt" | "resolvedAt">[];
  },
  now: number,
): StatusSnapshot {
  const { page, windows, incidents, monitors, alerts } = rows;
  const since = now - STATUS_HISTORY_DAYS * 86_400_000;
  const components = rows.components.slice().sort(componentOrder);
  const linked = components.some((component) => (component.monitorIds ?? []).length > 0);
  const names = new Map(components.map((component) => [component.id, component.name]));
  const inProgress = windows
    .filter((row) => row.phase === "in_progress")
    .sort((a, b) => a.endsAt - b.endsAt);
  const groups: SnapshotGroup[] = [];
  let overall: ComponentStatus = "operational";
  for (const component of components) {
    const { derived, status } = shownStatus(component, incidents, monitors, inProgress);
    overall = worseStatus(overall, derived);
    let group = groups.find((candidate) => candidate.name === component.group);
    if (!group) {
      if (component.group === null) {
        group = { name: null, components: [] };
        groups.unshift(group);
      } else {
        group = {
          name: component.group,
          components: [],
          key: statusFollowKey("g", component.group),
        };
        groups.push(group);
      }
    }
    const monitorIds = component.monitorIds ?? [];
    const key = statusFollowKey("c", component.id);
    group.components.push(
      monitorIds.length > 0
        ? {
            name: component.name,
            status,
            uptime: uptime(
              monitorIds,
              monitors,
              alerts,
              now,
              windows.filter((window) => window.componentIds.includes(component.id)),
            ),
            key,
          }
        : { name: component.name, status, key },
    );
  }
  const toWindow = (row: MaintenanceRow): SnapshotMaintenance => ({
    title: row.title,
    body: row.body,
    components: row.componentIds.flatMap((id) => names.get(id) ?? []),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    publishedAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.outage === true && { outage: true as const }),
  });
  const upcoming = windows
    .filter((row) => row.phase === "scheduled")
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, STATUS_UPCOMING_MAX);
  const toPublic = (row: StatusIncidentRow): SnapshotIncident => ({
    title: row.title,
    status: row.status,
    impact: row.impact,
    components: row.componentIds.flatMap((id) => names.get(id) ?? []),
    publishedAt: row.publishedAt,
    resolvedAt: row.resolvedAt,
    updates: row.updates
      .map(({ at, status, body }) => ({ at, status, body }))
      .sort((a, b) => b.at - a.at),
    updatedAt: row.updatedAt,
  });
  const active = incidents
    .filter((row) => row.status !== "resolved")
    .sort(
      (a, b) =>
        COMPONENT_STATUSES.indexOf(b.impact) - COMPONENT_STATUSES.indexOf(a.impact) ||
        b.publishedAt - a.publishedAt,
    );
  for (const row of active) overall = worseStatus(overall, row.impact);
  const history = incidents
    .filter((row) => row.status === "resolved" && (row.resolvedAt ?? 0) >= since)
    .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0))
    .slice(0, STATUS_HISTORY_MAX);
  const base = {
    title: page.title,
    locale: page.locale,
    generatedAt: now,
    status: overall,
    groups,
    active: active.map(toPublic),
    history: history.map(toPublic),
  };
  // No uptime bar, no window and so no component under maintenance: version 1, which every reader renders.
  if (!linked && inProgress.length === 0 && upcoming.length === 0) return { v: 1, ...base };
  return {
    v: STATUS_SNAPSHOT_VERSION,
    ...base,
    maintenance: inProgress.map(toWindow),
    upcoming: upcoming.map(toWindow),
  };
}

/** The status page's mutations clients may send (the page's own settings go through the API, see above). */
export const statusMutations = [
  createStatusComponent,
  updateStatusComponent,
  deleteStatusComponent,
  linkComponentMonitors,
  reorderStatusComponents,
  linkComponentServices,
  publishIncidentUpdate,
  editPublishedUpdate,
  removePublishedUpdate,
  unpublishIncident,
] as const;
