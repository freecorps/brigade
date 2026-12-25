// The sync engine's storage side for one shard (RFC 0004): the row store, the monotonic version, the bounded
// change log, stored mutation results for de-duplication and the outbox. No sockets here; `WorkspaceDO` wires
// this to the WebSocket protocol. Everything is synchronous SQLite, so a caller never yields mid-operation.

import {
  followedState,
  lookup,
  mutations,
  newId,
  queries,
  runMutation,
  runQuery,
  serverMutations,
  TABLES,
  type Actor,
  type AnyQuery,
  type BrigadeTables,
  type DomainEvent,
  type MonitorRow,
  type MutationContext,
  type Permission,
  type QueryResult,
  type RandomBytes,
  type Role,
} from "@freecorps/brigade-schema";
import { OUTBOX_SCHEMA, writeOutbox, type BrigadeEvent } from "./outbox.ts";
import { SqlStore, StorageFailure, type RowChange } from "./store.ts";
import {
  MUTATION_RETENTION_MS,
  type MutationResultMessage,
  type SubscriptionChanges,
  type WireRow,
} from "@freecorps/brigade-sync/protocol";

/**
 * The tables the public status page's snapshot is built from (`statusSnapshot`, packages/schema), and the page's own
 * domain: adding one pushes the page again, so its snapshot names the workspace a custom hostname checks for (RFC
 * 0012 "Custom domains") even when it was last pushed before that field existed.
 */
const STATUS_TABLES: ReadonlySet<string> = new Set([
  "status_page",
  "status_components",
  "status_incidents",
  "status_maintenance",
  "status_domain",
]);

/**
 * Whether `changes` put the public status page's snapshot out of date (RFC 0012): a change to its own tables, an
 * alert of a monitor some component is linked to (it moves that component's uptime bar, "Uptime"), or a monitor some
 * component follows turning down or no longer down, or starting or stopping to count (paused, resumed, recovered,
 * started over: "Status from monitors"). Every
 * other alert and monitor change leaves the page alone, so a busy monitor nobody shows, or a followed one's routine
 * reports, never rebuild it.
 */
export function touchesStatusPage(
  changes: readonly (Pick<RowChange, "table" | "id"> &
    Partial<Pick<RowChange, "before" | "after">>)[],
  store: Pick<SqlStore, "get" | "scan">,
): boolean {
  if (changes.some((change) => STATUS_TABLES.has(change.table))) return true;
  const alerts = changes.filter((change) => change.table === "alerts");
  const flipped = changes.filter(
    (change) =>
      change.table === "monitors" &&
      followedState(change.before as MonitorRow | undefined) !==
        followedState(change.after as MonitorRow | undefined),
  );
  if (alerts.length === 0 && flipped.length === 0) return false;
  const components = store.scan("status_components");
  const linked = new Set(components.flatMap((component) => component.monitorIds ?? []));
  if (linked.size === 0) return false;
  const followed = new Set(
    components
      .filter((component) => component.followMonitors === true)
      .flatMap((component) => component.monitorIds ?? []),
  );
  if (
    flipped.some(
      (change) =>
        followed.has(change.id) ||
        (linked.has(change.id) &&
          (change.before as MonitorRow | undefined)?.paused !==
            (change.after as MonitorRow | undefined)?.paused),
    )
  )
    return true;
  return alerts.some((change) => {
    const alert = store.get("alerts", change.id);
    return alert !== undefined && linked.has(alert.monitorId);
  });
}

/** How many versions the change log keeps. A resume from further back gets a snapshot instead of a patch. */
export const CHANGE_LOG_VERSIONS = 1000;
/**
 * How long a mutation's result is kept for de-duplication, from when the shard ran it (the protocol's
 * `MUTATION_RETENTION_MS`). Clients never re-send a mutation older than this.
 */
export const RESULT_RETENTION_MS = MUTATION_RETENTION_MS;

const SCHEMA = `
  create table if not exists shard_meta (key text primary key, value) without rowid;
  create table if not exists change_log (
    version integer not null,
    tbl text not null,
    id text not null,
    primary key (version, tbl, id)
  ) without rowid;
  create table if not exists mutation_results (
    actor_id text not null,
    client_id text not null,
    mutation_id text not null,
    at integer not null,
    result text not null,
    primary key (actor_id, client_id, mutation_id)
  ) without rowid;
  create index if not exists mutation_results_at on mutation_results (at);
  create table if not exists request_keys (
    actor_id text not null,
    key text not null,
    at integer not null,
    request text not null,
    primary key (actor_id, key)
  ) without rowid;
  create index if not exists request_keys_at on request_keys (at);
  ${OUTBOX_SCHEMA}
`;

export type MutateInput = {
  clientId: string;
  mutationId: string;
  actor: Actor;
  name: unknown;
  args: unknown;
  now: number;
  /**
   * Set only for the Worker's own calls (provisioning): it may also run server-only mutations such as
   * `workspace.create`. A socket's mutations are looked up among the client-facing ones alone.
   */
  internal?: boolean;
};

export type MutateOutcome = {
  result: MutationResultMessage;
  /** Changed rows of synced tables, when the mutation committed; what the patches are built from. */
  changes: RowChange[];
};

export type Logger = (message: string, fields: Record<string, unknown>) => void;

type Committed = { changes: RowChange[]; result: MutationResultMessage };

export class Shard {
  readonly store: SqlStore;
  private readonly sql: SqlStorage;
  private current: string;

  constructor(
    storage: DurableObjectStorage,
    private readonly options: {
      /** `workspace` for `WorkspaceDO`; part of every event's `source`. */
      shard: string;
      randomBytes: RandomBytes;
      log: Logger;
      /** Default `CHANGE_LOG_VERSIONS`; tests lower it. */
      changeLogVersions?: number;
      /** The instance's caps, handed to every mutation (`MutationContext.limits`). */
      limits?: MutationContext["limits"];
      /**
       * Called after a mutation that wrote events commits (outside its transaction), so the owner can arm the
       * outbox drain. Must not throw.
       */
      onOutbox?: () => void;
      /**
       * Called with the events a mutation wrote to the outbox, inside its transaction, so the owner can keep its own
       * rows about them in the same commit. Must not throw.
       */
      outboxed?: (events: readonly BrigadeEvent[], now: number) => void;
      /**
       * Called after every mutation commits (outside its transaction, after `onOutbox`), with the rows it changed, so
       * the owner can react to the tables it cares about only. Must not throw.
       */
      onCommit?: (changes: readonly RowChange[]) => void;
    },
  ) {
    this.sql = storage.sql;
    this.store = new SqlStore(storage);
    // Spike storage from before results were keyed by actor: the table is only a de-duplication cache.
    const [results] = this.sql
      .exec<{ sql: string }>("select sql from sqlite_master where name = 'mutation_results'")
      .toArray();
    if (results && !results.sql.includes("actor_id")) this.sql.exec("drop table mutation_results");
    this.sql.exec(SCHEMA);
    this.current = this.text("epoch") ?? this.rotateEpoch();
  }

  /**
   * Opaque id created with the storage and replaced on every restore; versions only compare within one epoch
   * (RFC 0004). A token (`ep_<ULID>`), as the protocol requires.
   */
  get epoch(): string {
    return this.current;
  }

  /**
   * Writes a new epoch. Every restore of this shard's storage calls it before the shard serves a socket again
   * (RFC 0004 "Shard server"): a restored shard reuses versions for other changes, and only a new epoch makes
   * every client's resume point invalid, so each resume gets a snapshot. Also how the epoch is first created.
   */
  rotateEpoch(): string {
    const epoch = newId("ep", Date.now(), this.options.randomBytes);
    this.sql.exec(
      "insert into shard_meta (key, value) values ('epoch', ?) on conflict (key) do update set value = excluded.value",
      epoch,
    );
    this.current = epoch;
    return epoch;
  }

  /** The last committed version; 0 before the first mutation. */
  version(): number {
    return this.meta("version") ?? 0;
  }

  /** The change log holds every change after this version; a resume from before it gets a snapshot. */
  logStart(): number {
    return this.meta("log_start") ?? 0;
  }

  /** The workspace this shard serves, recorded on first use. */
  workspace(): string | undefined {
    return this.text("workspace");
  }

  /** Records the workspace id, or returns false if the shard already serves another one. */
  claim(workspaceId: string): boolean {
    const current = this.workspace();
    if (current === undefined) {
      this.sql.exec("insert into shard_meta (key, value) values ('workspace', ?)", workspaceId);
      return true;
    }
    return current === workspaceId;
  }

  /**
   * A stored result for a retried mutation, if it is still within retention. Results are kept apart per actor and
   * client: another actor reusing a client id and mutation id never gets this one's result.
   */
  storedResult(
    actorId: string,
    clientId: string,
    mutationId: string,
    now: number,
  ): MutationResultMessage | undefined {
    const [row] = this.sql
      .exec<{ result: string }>(
        `select result from mutation_results
         where actor_id = ? and client_id = ? and mutation_id = ? and at >= ?`,
        actorId,
        clientId,
        mutationId,
        now - RESULT_RETENTION_MS,
      )
      .toArray();
    return row && (JSON.parse(row.result) as MutationResultMessage);
  }

  /**
   * When the stored result was saved (the mutation's `now`), within retention like `storedResult`: a retried create
   * remakes the id it made from it (src/rest.ts).
   */
  storedAt(actorId: string, clientId: string, mutationId: string, now: number): number | undefined {
    const [row] = this.sql
      .exec<{ at: number }>(
        `select at from mutation_results
         where actor_id = ? and client_id = ? and mutation_id = ? and at >= ?`,
        actorId,
        clientId,
        mutationId,
        now - RESULT_RETENTION_MS,
      )
      .toArray();
    return row?.at;
  }

  /**
   * Ties an HTTP request's `Idempotency-Key` to what the request is (`request`: a digest of its route, target and
   * body, src/rest.ts), within the results' retention. True when the key is new or was first sent with this same
   * request; false when the actor sent it with another one, which must then be refused rather than answered with the
   * first request's results.
   */
  claimRequestKey(actorId: string, key: string, request: string, now: number): boolean {
    const [row] = this.sql
      .exec<{ request: string }>(
        "select request from request_keys where actor_id = ? and key = ? and at >= ?",
        actorId,
        key,
        now - RESULT_RETENTION_MS,
      )
      .toArray();
    if (row) return row.request === request;
    this.sql.exec(
      `insert into request_keys (actor_id, key, at, request) values (?, ?, ?, ?)
       on conflict (actor_id, key) do update set at = excluded.at, request = excluded.request`,
      actorId,
      key,
      now,
      request,
    );
    return true;
  }

  /**
   * Runs a mutation as `actor` (RFC 0004): its rows, the version bump, the change log, the outbox and its stored
   * result all commit in one transaction, or none do. The caller checks `storedResult` first.
   *
   * A failed mutation's result is stored too, so a retry gets the same answer, except `unknown_mutation` (a later
   * deploy may know the name). A storage failure anywhere in the mutation's transaction (a store read or write in
   * `apply`, the commit hook, the transaction itself) is not the mutation's answer: it rolls back, nothing is
   * stored and it is rethrown, so the socket closes and the client replays the mutation. Only an exception from the
   * mutation's own code becomes a stored `internal`.
   *
   * Once this returns a committed version nothing else runs before the caller sends the result and the patches:
   * housekeeping (pruning old results) runs first, and a failure there is only logged.
   */
  mutate(input: MutateInput): MutateOutcome {
    const { clientId, mutationId, actor, now } = input;
    const workspaceId = this.workspace();
    if (workspaceId === undefined) throw new Error("Shard has no workspace yet");
    const ctx: MutationContext = { actor, now, server: true, limits: this.options.limits };
    // Set by `commit`; a box, because TypeScript does not see assignments made inside the callback.
    const done: { committed?: Committed; failed?: { error: unknown } } = {};

    this.prune(now);
    this.store.track();
    let outcome;
    try {
      outcome = runMutation(
        input.internal ? serverMutations : mutations,
        input.name,
        input.args,
        this.store,
        ctx,
        {
          commit: (events) => {
            try {
              done.committed = this.commit(events, { ...input, workspaceId });
            } catch (error) {
              // `runMutation` would answer it with `internal`; it is rethrown below instead.
              done.failed = { error };
              throw error;
            }
          },
          onError: (error, name) => {
            if (done.failed) return;
            // From the store under the mutation, not from its code: rethrown below, never stored.
            if (error instanceof StorageFailure) done.failed = { error };
            else this.options.log("mutation failed", { mutation: name, error });
          },
        },
      );
    } finally {
      this.store.untrack();
    }
    if (done.failed) throw done.failed.error;
    // The commit hook ran but the transaction still failed (it could not commit): nothing is stored.
    if (done.committed && !outcome.ok)
      throw new StorageFailure("the mutation's transaction failed");

    if (outcome.ok && done.committed) {
      if (outcome.events.length > 0) this.options.onOutbox?.();
      this.options.onCommit?.(done.committed.changes);
      return done.committed;
    }
    const result: MutationResultMessage = outcome.ok
      ? // Unreachable: `commit` runs before every success. Kept so a broken invariant cannot lose the reply.
        {
          type: "mutationResult",
          mutationId,
          ok: false,
          error: { code: "internal", message: "failed" },
        }
      : { type: "mutationResult", mutationId, ok: false, error: outcome.error };
    if (result.ok || result.error.code !== "unknown_mutation") {
      this.saveResult(actor.id, clientId, mutationId, now, result);
    }
    return { result, changes: [] };
  }

  /** `runMutation`'s commit hook, inside the mutation's transaction: version, change log, outbox and result. */
  private commit(
    events: readonly DomainEvent[],
    input: MutateInput & { workspaceId: string },
  ): Committed {
    const { clientId, mutationId, actor, now, workspaceId } = input;
    const version = this.version() + 1;
    this.setMeta("version", version);
    const changes = this.store.changes().filter((change) => !TABLES[change.table].serverOnly);
    this.store.stamp(changes, version);
    for (const { table, id } of changes) {
      this.sql.exec(
        "insert into change_log (version, tbl, id) values (?, ?, ?)",
        version,
        table,
        id,
      );
    }
    this.compact(version);
    // The public status page's snapshot is out of date (RFC 0012): set in the change's own transaction, so the
    // shard's alarm pushes a new one even if the object dies right after this commit.
    if (touchesStatusPage(changes, this.store)) this.setMeta("status_dirty", version);
    const written = writeOutbox(this.sql, events, {
      workspaceId,
      shard: this.options.shard,
      actor,
      now,
      version,
      randomBytes: this.options.randomBytes,
    });
    // Inside the mutation's transaction: whatever the owner's hook does, it never fails the commit.
    if (written.length > 0) {
      try {
        this.options.outboxed?.(written, now);
      } catch (error) {
        this.options.log("outboxed hook failed", { error: String(error) });
      }
    }
    const result: MutationResultMessage = { type: "mutationResult", mutationId, ok: true, version };
    this.saveResult(actor.id, clientId, mutationId, now, result);
    return { changes, result };
  }

  /** Runs a query for a subscription (permission and args checked by `runQuery`). */
  query(
    name: unknown,
    args: unknown,
    role: Role,
    scopes?: readonly Permission[],
  ): QueryResult<WireRow> {
    return runQuery(queries, name, args, this.store, role, {
      onError: (error, query) => this.options.log("query failed", { query, error }),
      // An API token's (RFC 0014): it reads only what its scopes hold.
      ...(scopes ? { scopes } : {}),
    }) as QueryResult<WireRow>;
  }

  /**
   * A resume patch for `query` from `{ version, epoch }`, or undefined when a snapshot is needed: another epoch,
   * a version ahead of this shard (a restore) or older than the change log. The patch holds rows changed since
   * then that are in the result now, and the changed ids that are not (they may have left it; a delete for a row
   * the client lacks is a no-op).
   */
  resume(
    query: AnyQuery,
    rows: readonly WireRow[],
    from: { version: number; epoch: string },
  ): SubscriptionChanges | undefined {
    const since = from.version;
    if (from.epoch !== this.epoch || since < this.logStart() || since > this.version()) {
      return undefined;
    }
    const changed = new Set(
      this.sql
        .exec<{ id: string }>(
          "select distinct id from change_log where version > ? and tbl = ?",
          since,
          query.table,
        )
        .toArray()
        .map((row) => row.id),
    );
    const upserts = rows.filter((row) => changed.has(row.id));
    const present = new Set(rows.map((row) => row.id));
    const deletes = [...changed].filter((id) => !present.has(id)).sort();
    return { upserts, deletes };
  }

  /** Drops change-log versions beyond the bound; resumes from before `log_start` get a snapshot. */
  private compact(version: number): void {
    const start = version - (this.options.changeLogVersions ?? CHANGE_LOG_VERSIONS);
    if (start <= this.logStart()) return;
    this.sql.exec("delete from change_log where version <= ?", start);
    this.setMeta("log_start", start);
  }

  /** Drops results past retention. Housekeeping: a failure is logged, never fails the mutation. */
  private prune(now: number): void {
    try {
      this.sql.exec("delete from mutation_results where at < ?", now - RESULT_RETENTION_MS);
      this.sql.exec("delete from request_keys where at < ?", now - RESULT_RETENTION_MS);
    } catch (error) {
      this.options.log("pruning mutation results failed", { error });
    }
  }

  private saveResult(
    actorId: string,
    clientId: string,
    mutationId: string,
    now: number,
    result: MutationResultMessage,
  ): void {
    this.sql.exec(
      `insert into mutation_results (actor_id, client_id, mutation_id, at, result) values (?, ?, ?, ?, ?)
       on conflict (actor_id, client_id, mutation_id) do update set at = excluded.at, result = excluded.result`,
      actorId,
      clientId,
      mutationId,
      now,
      JSON.stringify(result),
    );
  }

  private text(key: string): string | undefined {
    const [row] = this.sql
      .exec<{ value: string }>("select value from shard_meta where key = ?", key)
      .toArray();
    return row?.value;
  }

  private meta(key: string): number | undefined {
    const [row] = this.sql
      .exec<{ value: number }>("select value from shard_meta where key = ?", key)
      .toArray();
    return row?.value;
  }

  /** The version whose change last touched the status page's snapshot, if it has not been pushed since. */
  statusDirty(): number | undefined {
    return this.meta("status_dirty");
  }

  /**
   * Marks the snapshot pushed as of `version`. A change committed while the push was under way set a newer version,
   * which stays, so that change is pushed too.
   */
  statusPushed(version: number): void {
    this.sql.exec("delete from shard_meta where key = 'status_dirty' and value <= ?", version);
  }

  private setMeta(key: string, value: number): void {
    this.sql.exec(
      "insert into shard_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
      key,
      value,
    );
  }
}

/**
 * What `changes` do to one subscription's result: rows in it now (entered or changed) are upserts, ids that were
 * in it and are not any more are deletes; undefined if it is untouched. Membership is `evaluateQuery`'s: a query
 * with a `key` holds only the row with that id, and one with a `range` only rows in it, whatever its filter says. Throws if the query's code does.
 */
export function subscriptionChanges(
  query: AnyQuery,
  args: unknown,
  changes: readonly RowChange[],
): SubscriptionChanges | undefined {
  const key = query.key?.(args);
  const range = query.range?.(args);
  const member = (row: WireRow | undefined) =>
    row !== undefined &&
    (key === undefined || row.id === key) &&
    (range === undefined || (row.id >= range.from && row.id < range.to)) &&
    query.filter(row as BrigadeTables[typeof query.table], args);
  const patch: SubscriptionChanges = { upserts: [], deletes: [] };
  for (const change of changes) {
    if (change.table !== query.table) continue;
    if (member(change.after)) patch.upserts.push(change.after!);
    else if (member(change.before)) patch.deletes.push(change.id);
  }
  return patch.upserts.length || patch.deletes.length ? patch : undefined;
}

/** The registry entry for a query name off the wire (own entries only). */
export const findQuery = (name: unknown): AnyQuery | undefined => lookup(queries, name);
