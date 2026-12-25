// Member management in the workspace shard (RFC 0003 "Members", RFC 0006 "Who is paged"). D1 (Better Auth's
// `member` table) is the authority on who is a member and with which role; the shard keeps a copy (`members`) that
// paging and role assignment read, so a page never waits on D1. A change goes:
//
// 1. D1 first, from inside the shard and under its member lock, so no two changes (or a change and a reconcile) of
//    one workspace interleave between reading D1 and writing it. The write re-checks in SQL that it does not drop
//    the last owner, in case D1 was edited outside Brigade meanwhile.
// 2. Then the shard: a server-only `member.*` mutation updates the copy (removal deletes the member's devices in
//    the same transaction) and writes the event to the outbox (RFC 0005).
// 3. Then the member's open sockets close, so they reconnect with D1's answer (refused when removed, with the new
//    role otherwise).
//
// If step 2 fails after D1 committed, the request answers `not_applied` and the shard records the member and arms
// its alarm to catch up with D1 within `MEMBER_REPAIR_DELAY_MS` (`member.reconcile` as `MEMBERS_ACTOR`, or for a
// workspace too large to reconcile, `member.remove`/`member.changeRole` for each recorded member), retrying until
// it succeeds; every sync upgrade into the workspace reconciles too (arming the alarm when that fails), and so do the
// alarm a while after any activity (`periodic`) and a page whose copy is stale (`fresh`, failing open); each closes
// sockets acting with a role D1 no longer gives them. The same request again also finishes it: a leaver D1 already
// dropped may repeat their leave, and a member who may make the change has the shard catch up on that one member
// (as `MEMBERS_ACTOR`, never as the caller).
//
// A removal also leaves a short-lived tombstone (`MEMBER_TOMBSTONE_MS`): a sync upgrade the Worker authenticated
// just before the removal, arriving after it, is refused instead of restoring the member's copy, unless D1 has the
// member again (re-added), which the shard checks before refusing.

import {
  can,
  checkMemberChange,
  isRole,
  MAX_RECONCILED_MEMBERS,
  MEMBERS_ACTOR,
  newId,
  tokenReaches,
  type Actor,
  type MemberChange,
  type RandomBytes,
  type Role,
} from "@freecorps/brigade-schema";
import type { Logger, Shard } from "./shard.ts";
import type { RowChange } from "./store.ts";

/**
 * A member as D1 has them; `role` is Better Auth's text, which may not be a Brigade role. `resetAt`: when their
 * password was last reset (`user.passwordResetAt`, RFC 0002 "Auth"), or null.
 */
export type DirectoryMember = { userId: string; role: string; resetAt: number | null };

/** A member as `member.reconcile` takes them. */
type ReconciledMember = { id: string; role: Role; resetAt: number | null };

/** The workspace's members in D1, oldest first. */
export async function readDirectory(
  db: D1Database,
  workspaceId: string,
): Promise<DirectoryMember[]> {
  const { results } = await db
    .prepare(
      `select m."userId", m.role, u."passwordResetAt" as "resetAt" from member m
       left join "user" u on u.id = m."userId"
       where m."organizationId" = ? order by m."createdAt", m.id`,
    )
    .bind(workspaceId)
    .all<DirectoryMember>();
  return results;
}

/** One D1 snapshot. A known organization with no members yields a single null-extended row.
 * An unknown shard yields no rows. A failed read must propagate so the repair can retry. */
export async function readReconcileDirectory(db: D1Database, workspaceId: string) {
  const { results } = await db
    .prepare(
      `select m."userId", m.role, u."passwordResetAt" as "resetAt"
     from organization o left join member m on m."organizationId" = o.id
     left join "user" u on u.id = m."userId" where o.id = ?`,
    )
    .bind(workspaceId)
    .all<DirectoryMember | { userId: null }>();
  if (!results.length) return null;
  if (results[0]!.userId === null) return [];
  const members = brigadeMembers(results.filter((m): m is DirectoryMember => m.userId !== null));
  if (!members.length) throw new Error("Directory has no recognized roles");
  return members;
}

/** `userId`'s role in the workspace as D1 has it (Better Auth's text), or undefined when they are not a member. */
export async function readRole(
  db: D1Database,
  workspaceId: string,
  userId: string,
): Promise<string | undefined> {
  const row = await db
    .prepare(`select role from member where "organizationId" = ? and "userId" = ?`)
    .bind(workspaceId, userId)
    .first<{ role: string }>();
  return row?.role;
}

/**
 * Sets a member's role in D1 if it is still `from`, and never takes the role of the last owner. With `by`, only if
 * that member still holds that role too (the caller as the change was checked: a shard without a member lock, RFC
 * 0016, has nothing else to stop a caller demoted meanwhile). False when nothing changed (D1 moved since it was read).
 */
export async function writeRole(
  db: D1Database,
  workspaceId: string,
  userId: string,
  from: Role,
  to: Role,
  by?: { id: string; role: Role },
): Promise<boolean> {
  const result = await db
    .prepare(
      `update member set role = ?4
       where "organizationId" = ?1 and "userId" = ?2 and role = ?3
         and (?3 != 'owner' or ?4 = 'owner'
              or (select count(*) from member where "organizationId" = ?1 and role = 'owner') > 1)
         and (?5 is null
              or exists (select 1 from member where "organizationId" = ?1 and "userId" = ?5 and role = ?6))`,
    )
    .bind(workspaceId, userId, from, to, by?.id ?? null, by?.role ?? null)
    .run();
  return result.meta.changes === 1;
}

/**
 * Deletes a membership in D1 (never the last owner's) and, in the same transaction, moves the member's sessions that
 * had this workspace active to their oldest remaining one (or none), so their next page load does not open a
 * workspace they left. With `checked`, only if the member still has the role the change was checked against, and the
 * caller (`by`, unless it is the member leaving) still holds theirs: the shard on Ember has no member lock (RFC 0016).
 * False when nothing was deleted.
 */
export async function deleteMembership(
  db: D1Database,
  workspaceId: string,
  userId: string,
  checked?: { role: Role; by?: { id: string; role: Role } },
): Promise<boolean> {
  const [deleted] = await db.batch([
    db
      .prepare(
        `delete from member
         where "organizationId" = ?1 and "userId" = ?2
           and (role != 'owner'
                or (select count(*) from member where "organizationId" = ?1 and role = 'owner') > 1)
           and (?3 is null or role = ?3)
           and (?4 is null
                or exists (select 1 from member where "organizationId" = ?1 and "userId" = ?4 and role = ?5))`,
      )
      .bind(
        workspaceId,
        userId,
        checked?.role ?? null,
        checked?.by?.id ?? null,
        checked?.by?.role ?? null,
      ),
    db
      .prepare(
        `update session
         set "activeOrganizationId" =
           (select "organizationId" from member where "userId" = ?2 order by "createdAt", id limit 1)
         where "userId" = ?2 and "activeOrganizationId" = ?1
           and not exists (select 1 from member where "organizationId" = ?1 and "userId" = ?2)`,
      )
      .bind(workspaceId, userId),
  ]);
  return deleted!.meta.changes === 1;
}

/** What a member change answered (`WorkspaceDO.changeMember`, `PATCH`/`DELETE /workspaces/:id/members/:userId`). */
export type MemberChangeResult =
  | { ok: true }
  | {
      ok: false;
      /**
       * `forbidden`, `last_owner` (RFC 0003 rules), `not_found` (no such member, and nothing of theirs left in the
       * shard), `conflict` (D1 changed while this ran), `unavailable` (D1 failed: nothing changed), `not_applied`
       * (D1 changed, the shard did not yet: the repair alarm reconciles it within `MEMBER_REPAIR_DELAY_MS`).
       */
      code: "forbidden" | "last_owner" | "not_found" | "conflict" | "unavailable" | "not_applied";
    };

/**
 * Why the shard closes a member's sockets: they are no longer a member, their role changed, their password was
 * reset, which ended every session (`signOutUser` in src/workspace.ts), or the API token it acts as (RFC 0014) is no
 * longer backed by this shard (expired or revoked).
 */
export type SocketVerdict = "removed" | "role_changed" | "signed_out" | "token_ended";

/** The member a socket acts for: a member's own, or an API token's creator (RFC 0014); undefined for the rest. */
function actingFor(actor: Actor): string | undefined {
  if (actor.kind === "user") return actor.id;
  return actor.kind === "token" ? actor.by : undefined;
}

/** After a `not_applied`, the shard's alarm reconciles the members this soon, whether or not anyone connects. */
export const MEMBER_REPAIR_DELAY_MS = 10 * 1000;
/** A repair that failed (D1 down) is tried again this often until it succeeds. */
export const MEMBER_REPAIR_RETRY_MS = 30 * 1000;
/**
 * How long after a removal the shard refuses the removed member's sync upgrades on its own: far longer than an
 * upgrade takes from the Worker's D1 check to the shard. After it, the Worker's own check refuses them.
 */
export const MEMBER_TOMBSTONE_MS = 60 * 1000;
/**
 * A shard that has had activity (any change with events) since its member list last agreed with D1 reconciles from its
 * alarm this long after that (RFC 0006 "Who is paged"), so a member removed or demoted outside Brigade stops being
 * paged without anyone opening Brigade. One D1 read per period at most; an idle shard reads nothing.
 */
export const MEMBER_RECONCILE_PERIOD_MS = 10 * 60 * 1000;
/**
 * Before a page, a member list last checked against D1 longer ago than this is checked first (`Membership.fresh`).
 */
export const MEMBER_STALE_MS = 5 * 60 * 1000;
/**
 * How long a page waits on that check before it goes with the shard's copy: D1 must never be why a page is late or
 * missing, so a slow or failing D1 pages everyone the copy has (fail open).
 */
export const MEMBER_CHECK_BUDGET_MS = 1500;
/** After a check that failed or ran late, pages skip it this long, so a D1 outage does not cost every page its wait. */
export const MEMBER_CHECK_BACKOFF_MS = 30 * 1000;

// `at`: when the repair alarm wants to run; `target:<userId>`: a member whose change it owes the shard (when it was
// recorded); `gone:<userId>`: a removed member's tombstone (until when it holds); `reconciled`: when the member list
// last agreed with D1 whole; `active`: the first change with events since then (`touched`).
const REPAIR_SCHEMA = `
  create table if not exists member_repair (key text primary key, value integer not null) without rowid;
`;

/** What running `member.reconcile` did: changed the shard, found it already agreeing, or failed. */
type Repair = "repaired" | "unchanged" | "failed";

export class Membership {
  private tail: Promise<unknown> = Promise.resolve();
  private queued: Promise<boolean> | undefined;
  /** Until when pages skip the check before them (`fresh`), after one failed. In memory: a restart tries again. */
  private checkAfter = 0;

  constructor(
    private readonly options: {
      db: D1Database;
      shard: Shard;
      sql: SqlStorage;
      randomBytes: RandomBytes;
      log: Logger;
      /** Sends a committed version's patches to the open sockets. */
      committed(version: number, changes: RowChange[]): void;
      /** Closes every socket whose actor `judge` returns a verdict for. */
      closeSockets(judge: (actor: Actor, openedAt: number) => SocketVerdict | undefined): void;
      /** Brings the shard's alarm forward to `at` (or earlier); the alarm calls `repairDue`. */
      wake(at: number): void;
      /**
       * More repair the same alarm runs after the reconcile, under the member lock (owed invitation mutations,
       * src/invitations.ts): resolves true when nothing is left. Never rejects.
       */
      repairMore?(workspaceId: string | undefined): Promise<boolean>;
    },
  ) {
    options.sql.exec(REPAIR_SCHEMA);
  }

  /**
   * Runs `task` after every earlier one of this shard's member changes, reconciles and invitation changes
   * (src/invitations.ts) has finished: the member lock.
   */
  locked<T>(task: () => Promise<T>): Promise<T> {
    return this.exclusive(task);
  }

  /** Runs `task` after every earlier one of this shard's member changes and reconciles has finished. */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.catch(() => {});
    return run;
  }

  /**
   * `actorId` makes `change` to `targetId` (themselves to leave); see the file's comment for the order. Every rule
   * is checked before anything is repaired, and a repair (D1 already has the change: a retry, or an edit made outside
   * Brigade) runs as `MEMBERS_ACTOR` for the target alone (`catchUp`), so its events never name the caller.
   */
  change(
    workspaceId: string,
    actorId: string,
    targetId: string,
    change: MemberChange,
    token?: Actor,
  ): Promise<MemberChangeResult> {
    return this.exclusive(async () => {
      const result = await this.decide(workspaceId, actorId, targetId, change, token);
      if (!result.ok && result.code === "not_applied") this.armRepair(Date.now(), targetId);
      return result;
    });
  }

  /**
   * A leave D1 already has, sent again by the leaver: the shard's leftovers are checked first, so someone with none
   * (an outsider probing workspaces, or a leave already finished) never takes the member lock or reads D1.
   */
  finishLeave(workspaceId: string, userId: string): Promise<MemberChangeResult> {
    if (!this.leftovers(userId)) return Promise.resolve({ ok: false, code: "not_found" });
    return this.change(workspaceId, userId, userId, { kind: "remove" });
  }

  /** Whether the shard still has `userId`'s member copy or a device of theirs. */
  private leftovers(userId: string): boolean {
    const { store } = this.options.shard;
    return (
      store.get("members", userId) !== undefined ||
      store.scan("devices").some((device) => device.userId === userId)
    );
  }

  /**
   * `token`: the API token (RFC 0014) `actorId` (its creator) made the request through. The rules are the creator's,
   * with their role as D1 has it now, and a token's own (never an owner or admin, `checkMemberChange`); the mutation
   * runs as the token with the creator's role and the scopes the Worker checked (`members:manage`, which is all
   * `member.remove` and `member.changeRole` ask of a token), so its events name it.
   */
  private async decide(
    workspaceId: string,
    actorId: string,
    targetId: string,
    change: MemberChange,
    token?: Actor,
  ): Promise<MemberChangeResult> {
    const { db, shard, log } = this.options;
    let directory: DirectoryMember[];
    try {
      directory = await readDirectory(db, workspaceId);
    } catch (error) {
      log("member change: reading D1 failed", { error });
      return { ok: false, code: "unavailable" };
    }
    const members = brigadeMembers(directory);
    const actor = members.find((member) => member.id === actorId);
    const target = members.find((member) => member.id === targetId);
    // In D1 with a role Brigade does not know (Better Auth's own `member`, set outside Brigade): still a member, so
    // neither branch below may treat them as gone and announce a leave or removal D1 does not have. The shard
    // already drops such a member from its list on reconcile.
    const inD1 = (id: string) => directory.some((member) => member.userId === id);
    if ((!actor && inD1(actorId)) || (!target && inD1(targetId))) {
      return { ok: false, code: "forbidden" };
    }
    const copy = shard.store.get("members", targetId);
    const leftovers = this.leftovers(targetId);

    if (!actor) {
      // A leave whose shard step failed after D1 deleted the leaver: they may finish it themselves, so they stop
      // being paged without waiting for the repair alarm or someone else to connect.
      if (actorId !== targetId || change.kind !== "remove") return { ok: false, code: "forbidden" };
      if (!leftovers) return { ok: false, code: "not_found" };
      this.tombstone(targetId);
      // Without a copy their role is unknown: the event says so (null) rather than guess. Running as a viewer
      // grants nothing: leaving needs only membership.
      return this.apply(
        { kind: "user", id: actorId, role: copy?.role ?? "viewer" },
        "member.remove",
        targetId,
        { id: targetId, role: copy?.role ?? null, reason: "left" },
      );
    }

    if (!target) {
      // Gone from D1 already: a retry after the shard step failed, or an edit made outside Brigade. Only someone who
      // could have removed them may have the shard catch up, and only a real leftover answers anything but 404.
      const allowed =
        can(actor.role, "members:manage") &&
        (copy?.role !== "owner" || actor.role === "owner") &&
        (!token || tokenReaches(copy?.role ?? null));
      if (!allowed) return { ok: false, code: "forbidden" };
      if (change.kind === "role" || !leftovers) return { ok: false, code: "not_found" };
      return this.catchUp(targetId, members);
    }

    const owners = members.filter((member) => member.role === "owner").length;
    const check = checkMemberChange(
      { ...actor, kind: token ? "token" : "user" },
      target,
      change,
      owners,
    );
    if (!check.ok && check.code !== "conflict") return check;
    // D1 already has the role (a retry): bring the shard's copy along if it lags.
    if (!check.ok) return this.catchUp(targetId, members);

    let written: boolean;
    try {
      written =
        change.kind === "role"
          ? await writeRole(db, workspaceId, targetId, target.role, change.role)
          : await deleteMembership(db, workspaceId, targetId);
    } catch (error) {
      log("member change: writing D1 failed", { error });
      return { ok: false, code: "unavailable" };
    }
    if (!written) return { ok: false, code: "conflict" };
    if (change.kind === "remove") this.tombstone(targetId);

    const by: Actor = token
      ? { ...token, role: actor.role }
      : { kind: "user", id: actor.id, role: actor.role };
    return change.kind === "role"
      ? this.apply(by, "member.changeRole", targetId, {
          id: targetId,
          from: target.role,
          to: change.role,
        })
      : this.apply(by, "member.remove", targetId, {
          id: targetId,
          role: target.role,
          reason: actorId === targetId ? "left" : "removed",
        });
  }

  /**
   * Brings the shard's copy of one member in line with D1's `members`, as `MEMBERS_ACTOR`: `member.remove`
   * (`reconciled`) when D1 no longer has them and the shard still holds something of theirs, `member.changeRole`
   * when the copy's role lags. Touches no other member, so it works in a workspace too large to reconcile.
   * `not_applied` when the shard failed.
   */
  private catchUp(targetId: string, members: ReconciledMember[]): MemberChangeResult {
    const target = members.find((member) => member.id === targetId);
    const copy = this.options.shard.store.get("members", targetId);
    if (!target) {
      if (!this.leftovers(targetId)) return { ok: true };
      this.tombstone(targetId);
      return this.apply(MEMBERS_ACTOR, "member.remove", targetId, {
        id: targetId,
        role: copy?.role ?? null,
        reason: "reconciled",
      });
    }
    if (!copy || copy.role === target.role) return { ok: true };
    return this.apply(MEMBERS_ACTOR, "member.changeRole", targetId, {
      id: targetId,
      from: copy.role,
      to: target.role,
    });
  }

  /**
   * Runs a `member.*` mutation for a change D1 already has (once per change: the callers skip it when the shard
   * already agrees), then closes the target's sockets. A failure is `not_applied`, logged as an error: D1 and the
   * shard disagree until the repair alarm (or the next sync upgrade) reconciles them.
   */
  private apply(
    actor: Actor,
    name: "member.changeRole" | "member.remove",
    targetId: string,
    args: object,
  ): MemberChangeResult {
    const { shard, log } = this.options;
    try {
      const now = Date.now();
      const { result, changes } = shard.mutate({
        clientId: "api",
        mutationId: newId("mut", now, this.options.randomBytes),
        actor,
        name,
        args,
        now,
        internal: true,
      });
      if (!result.ok) {
        log("member change not applied to the shard", { name, code: result.error.code });
        return { ok: false, code: "not_applied" };
      }
      this.options.committed(result.version, changes);
    } catch (error) {
      log("member change not applied to the shard", { name, error });
      return { ok: false, code: "not_applied" };
    }
    // The target's own sockets, and their API tokens' (RFC 0014): a token acts with its creator's role.
    this.options.closeSockets((socketActor) =>
      actingFor(socketActor) === targetId
        ? name === "member.remove"
          ? "removed"
          : "role_changed"
        : undefined,
    );
    return { ok: true };
  }

  /**
   * Runs `member.reconcile` as `MEMBERS_ACTOR` with D1's `members` and closes sockets acting as someone D1 no longer
   * has, or with a role it no longer gives them. Never throws.
   */
  private repair(members: ReconciledMember[]): Repair {
    const { shard, log } = this.options;
    let outcome: Repair;
    try {
      const now = Date.now();
      const { result, changes } = shard.mutate({
        clientId: "api",
        mutationId: newId("mut", now, this.options.randomBytes),
        actor: MEMBERS_ACTOR,
        name: "member.reconcile",
        args: { members, confirmedEmpty: members.length === 0 },
        now,
        internal: true,
      });
      if (result.ok) {
        this.options.committed(result.version, changes);
        outcome = "repaired";
      } else if (result.error.code === "conflict") {
        outcome = "unchanged";
      } else {
        log("member reconcile refused", { code: result.error.code });
        return "failed";
      }
    } catch (error) {
      log("member reconcile failed", { error });
      return "failed";
    }
    const byId = new Map(members.map((member) => [member.id, member]));
    this.options.closeSockets((actor, openedAt) => {
      const userId = actingFor(actor);
      if (userId === undefined) return undefined;
      const member = byId.get(userId);
      if (member === undefined) return "removed";
      // Opened before the password reset that ended its session: its own close may have failed (RFC 0002 "Auth"). An
      // API token is no session: a reset leaves it working.
      if (actor.kind === "user" && member.resetAt !== null && openedAt < member.resetAt) {
        return "signed_out";
      }
      return member.role === actor.role ? undefined : "role_changed";
    });
    return outcome;
  }

  /**
   * Makes the shard's member list agree with D1 (`member.reconcile`) and closes sockets D1 no longer backs. Run after
   * every sync upgrade, without holding it up, and by the repair alarm; at most one waits behind a running one. A
   * workspace D1 does not know (a dev shard) is left alone. Resolves false when D1 or the shard failed; never throws.
   */
  reconcile(workspaceId: string): Promise<boolean> {
    if (this.queued) return this.queued;
    const run = this.exclusive(async () => {
      this.queued = undefined;
      let members: ReconciledMember[] | null;
      try {
        members = await readReconcileDirectory(this.options.db, workspaceId);
      } catch (error) {
        this.options.log("member reconcile failed", { error });
        return false;
      }
      if (members === null) {
        this.settle([], () => true);
        this.agreed();
        return true;
      }
      if (members.length > MAX_RECONCILED_MEMBERS) {
        // Too many for one `member.reconcile`: the members whose change the shard missed are caught up one by
        // one, and an edit made outside Brigade is not (an error to act on, RFC 0006).
        this.options.log(
          "too many members to reconcile: the shard may page members D1 removed or demoted outside Brigade",
          {
            members: members.length,
            max: MAX_RECONCILED_MEMBERS,
            error: "member_limit",
          },
        );
        let caughtUp = true;
        this.settle(members, (userId) => {
          const done = this.catchUp(userId, members).ok;
          caughtUp &&= done;
          return done;
        });
        // Reading D1 again would repair nothing more: the period bounds how often it is tried.
        if (caughtUp) this.agreed();
        return caughtUp;
      }
      if (this.repair(members) === "failed") return false;
      this.settle(members, () => true);
      this.agreed();
      return true;
    });
    this.queued = run;
    return run;
  }

  /**
   * After D1 was read whole (`members`): forgets each recorded target `done` says is caught up, and the tombstones
   * of members D1 has again (re-added) or that ran out. Never throws.
   */
  private settle(members: ReconciledMember[], done: (userId: string) => boolean): void {
    try {
      const { sql } = this.options;
      const targets = sql
        .exec<{ key: string }>("select key from member_repair where key like 'target:%'")
        .toArray()
        .map((row) => row.key.slice("target:".length));
      for (const userId of targets) {
        if (done(userId)) sql.exec("delete from member_repair where key = ?", `target:${userId}`);
      }
      sql.exec("delete from member_repair where key like 'gone:%' and value <= ?", Date.now());
      const ids = new Set(members.map((member) => member.id));
      const tombstones = sql
        .exec<{ key: string }>("select key from member_repair where key like 'gone:%'")
        .toArray()
        .map((row) => row.key);
      for (const key of tombstones) {
        if (ids.has(key.slice("gone:".length)))
          sql.exec("delete from member_repair where key = ?", key);
      }
    } catch (error) {
      this.options.log("settling the member repair failed", { error });
    }
  }

  /**
   * The reconcile every signed-in member's sync upgrade starts: when it fails (D1 or the shard down), the repair
   * alarm takes over, so a copy the upgrade restored or a change the shard missed is not left until the next one.
   */
  async upgraded(workspaceId: string): Promise<void> {
    if (!(await this.reconcile(workspaceId))) this.armRepair(Date.now());
  }

  /**
   * Whether the shard refuses `userId`'s sync upgrade: they were removed within `MEMBER_TOMBSTONE_MS` and D1 does
   * not have them again. A tombstone is checked against D1 under the member lock (so no change of theirs is halfway)
   * before it refuses anyone, and dropped when D1 has them again (re-added: their own upgrade may well be the first to
   * arrive). When D1 fails the tombstone stands. Never throws.
   */
  async refuses(workspaceId: string, userId: string, now: number): Promise<boolean> {
    return (await this.standing(workspaceId, userId, now)) !== "member";
  }

  /**
   * `refuses`, saying why: `gone` when D1 confirmed the tombstone (they are not in it), `unknown` when D1 failed and
   * the tombstone stands alone. A caller that saw them in D1 itself in the same request answers `unknown` as a retry,
   * not as their leaving: the app forgets a workspace it is told it is no longer in.
   */
  async standing(
    workspaceId: string,
    userId: string,
    now: number,
  ): Promise<"member" | "gone" | "unknown"> {
    if (!this.gone(userId, now)) return "member";
    return this.exclusive(async () => {
      if (!this.gone(userId, Date.now())) return "member";
      const { db, sql, log } = this.options;
      let role: string | undefined;
      try {
        role = await readRole(db, workspaceId, userId);
      } catch (error) {
        log("checking a member tombstone against D1 failed", { error });
        return "unknown";
      }
      if (role === undefined || !isRole(role)) return "gone";
      try {
        sql.exec("delete from member_repair where key = ?", `gone:${userId}`);
      } catch (error) {
        log("dropping a member tombstone failed", { error });
      }
      return "member";
    });
  }

  /** Whether `userId` was removed from this shard within `MEMBER_TOMBSTONE_MS` (and D1 has not re-added them). */
  private gone(userId: string, now: number): boolean {
    try {
      const row = this.options.sql
        .exec<{ value: number }>("select value from member_repair where key = ?", `gone:${userId}`)
        .toArray()[0];
      return row !== undefined && row.value > now;
    } catch (error) {
      // The Worker's D1 check stands; the upgrade's reconcile catches anything it let through.
      this.options.log("reading a member tombstone failed", { error });
      return false;
    }
  }

  /** Records that `userId` was removed, for `gone`. Never throws: the upgrade's reconcile is the fallback. */
  private tombstone(userId: string): void {
    try {
      this.options.sql.exec(
        "insert into member_repair (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
        `gone:${userId}`,
        Date.now() + MEMBER_TOMBSTONE_MS,
      );
    } catch (error) {
      this.options.log("recording a member tombstone failed", { error });
    }
  }

  /**
   * Asks the shard's alarm for a repair `MEMBER_REPAIR_DELAY_MS` from `now` (or sooner, if one is already due), and
   * records `targetId`, the member whose change the shard missed, so a workspace too large to reconcile still
   * catches up on them.
   */
  armRepair(now: number, targetId?: string): void {
    try {
      if (targetId !== undefined) {
        this.options.sql.exec(
          "insert into member_repair (key, value) values (?, ?) on conflict (key) do nothing",
          `target:${targetId}`,
          now,
        );
      }
      const current = this.repairAt();
      const at = Math.min(current ?? Infinity, now + MEMBER_REPAIR_DELAY_MS);
      this.setRepairAt(at);
      this.options.wake(at);
    } catch (error) {
      // The next sync upgrade reconciles anyway.
      this.options.log("arming the member repair failed", { error });
    }
  }

  /** Records that the member list agrees with D1 now. Never throws. */
  private agreed(): void {
    try {
      this.put("reconciled", Date.now());
    } catch (error) {
      this.options.log("recording a member reconcile failed", { error });
    }
  }

  private read(key: string): number | null {
    const row = this.options.sql
      .exec<{ value: number }>("select value from member_repair where key = ?", key)
      .toArray()[0];
    return row?.value ?? null;
  }

  private put(key: string, value: number): void {
    this.options.sql.exec(
      "insert into member_repair (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
      key,
      value,
    );
  }

  /**
   * A change with events committed (the shard's `onOutbox`): the first one since the last reconcile is recorded, and
   * the alarm set for the reconcile it asks for (`periodic`), `MEMBER_RECONCILE_PERIOD_MS` after the last one. One
   * write per period. Never throws.
   */
  touched(now: number): void {
    try {
      const active = this.read("active");
      const reconciled = this.read("reconciled");
      if (active !== null && (reconciled === null || active > reconciled)) return;
      this.put("active", now);
      this.options.wake(Math.max(now, (reconciled ?? now) + MEMBER_RECONCILE_PERIOD_MS));
    } catch (error) {
      this.options.log("recording shard activity failed", { error });
    }
  }

  /**
   * The alarm's periodic reconcile (RFC 0006 "Who is paged", Q18): after activity since the last reconcile, one is
   * due `MEMBER_RECONCILE_PERIOD_MS` after that reconcile (after the activity, for a shard never reconciled since
   * this was deployed; a page does not wait for it, `fresh`). A due one asks for
   * the repair now (`repairDue` runs it, and retries it while D1 fails). Returns when the next is due, or null with no
   * activity to answer.
   */
  periodic(now: number): number | null {
    const active = this.read("active");
    const reconciled = this.read("reconciled");
    if (active === null || (reconciled !== null && active <= reconciled)) return null;
    const at = (reconciled ?? active) + MEMBER_RECONCILE_PERIOD_MS;
    if (at > now) return at;
    const repair = this.repairAt();
    if (repair === null || repair > now) this.setRepairAt(now);
    return null;
  }

  /**
   * Before a page (RFC 0006 "Who is paged", Q18): when the member list last agreed with D1 more than `MEMBER_STALE_MS`
   * ago, reconciles first, so a member removed or demoted outside Brigade is not paged. Fails open: waits at most
   * `MEMBER_CHECK_BUDGET_MS` (the reconcile then finishes in the background), and a D1 that fails or is late leaves
   * the page to the shard's copy, logged, with the check skipped for `MEMBER_CHECK_BACKOFF_MS`. Never throws or
   * rejects, whatever the reconcile does (throws, rejects, never settles): a page waits `MEMBER_CHECK_BUDGET_MS` at
   * most and then goes with the copy.
   */
  async fresh(workspaceId: string, now: number): Promise<void> {
    try {
      if (now < this.checkAfter) return;
      const reconciled = this.read("reconciled");
      if (reconciled !== null && now - reconciled < MEMBER_STALE_MS) return;
    } catch (error) {
      this.options.log("reading the member list's age failed", { error });
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), this.checkBudgetMs);
    });
    // `reconcile` resolves false rather than reject, but a page must not rely on it: a throw or a rejection is a
    // failed check, never a failed page.
    const check = Promise.resolve()
      .then(() => this.reconcile(workspaceId))
      .catch((error: unknown) => {
        try {
          this.options.log("member reconcile before a page threw", { error: String(error) });
        } catch {
          // Logging is not worth the page.
        }
        return false;
      });
    const outcome = await Promise.race([check, late]).finally(() => clearTimeout(timer));
    if (outcome === true) return;
    this.checkAfter = Date.now() + MEMBER_CHECK_BACKOFF_MS;
    try {
      this.options.log("paging with the shard's member list: checking it against D1 failed", {
        outcome: outcome === "late" ? "late" : "failed",
      });
      // The alarm keeps at it, so the copy catches up without waiting for the next page.
      if (outcome === false) this.armRepair(Date.now());
    } catch {
      // The alarm's periodic reconcile still catches the copy up.
    }
  }

  /** `MEMBER_CHECK_BUDGET_MS`; a field so tests can shorten it. */
  checkBudgetMs = MEMBER_CHECK_BUDGET_MS;

  /** When the repair alarm wants to run next; null with nothing to repair. */
  repairAt(): number | null {
    const row = this.options.sql
      .exec<{ value: number }>("select value from member_repair where key = 'at'")
      .toArray()[0];
    return row?.value ?? null;
  }

  private setRepairAt(at: number | null): void {
    if (at === null) this.options.sql.exec("delete from member_repair where key = 'at'");
    else {
      this.options.sql.exec(
        "insert into member_repair (key, value) values ('at', ?) on conflict (key) do update set value = excluded.value",
        at,
      );
    }
  }

  /**
   * The shard alarm's member work: reconciles when a repair is due, and tries again every `MEMBER_REPAIR_RETRY_MS`
   * until one succeeds. Returns when it wants the alarm next, or null with nothing to repair.
   */
  async repairDue(workspaceId: string | undefined, now: number): Promise<number | null> {
    const at = this.repairAt();
    if (at === null) return null;
    if (at > now) return at;
    const reconciled = workspaceId === undefined || (await this.reconcile(workspaceId));
    // Run whether or not the reconcile worked: most of it needs no D1. Under the member lock, so a member change
    // cannot land between what it reads from D1 and what it writes to the shard.
    const rest = this.options.repairMore
      ? await this.exclusive(() => this.options.repairMore!(workspaceId))
      : true;
    if (reconciled && rest) {
      this.setRepairAt(null);
      return null;
    }
    const retry = now + MEMBER_REPAIR_RETRY_MS;
    this.setRepairAt(retry);
    return retry;
  }
}

/** D1's members that hold a Brigade role: the only ones a socket may act as (src/actor.ts `memberRole`). */
function brigadeMembers(directory: DirectoryMember[]): ReconciledMember[] {
  return directory.flatMap((member) =>
    isRole(member.role)
      ? [{ id: member.userId, role: member.role, resetAt: member.resetAt ?? null }]
      : [],
  );
}
