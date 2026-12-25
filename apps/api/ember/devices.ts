// A phone's registration over HTTP on a workspace's Ember shard (RFC 0006 "Device registration", RFC 0016 "Parity"):
// `WorkspaceDO.registerDevice`'s shard steps, as one Ember mutation. The Worker does the D1 part around it
// (src/ember-devices.ts): the sessions D1 still lists as ended here first, a member tombstone checked against D1, and
// the session of another member's phone looked up before it is freed. A registration over a socket goes through
// `workspace:mutate`, which refreshes the device the same way (`touchDevice`, ember/workspace.ts).

import { internalMutationGeneric, v, type MutationCtx } from "@freecorps/ember-server";
import {
  ACCOUNT_ACTOR,
  mutations,
  serverMutations,
  type Actor,
  type BrigadeTables,
  type EmberStore,
} from "@freecorps/brigade-schema";
import type { DeviceRegisterResult } from "../src/workspace.ts";
import { sessionTarget } from "../src/paging.ts";
import { EMBER_MEMBER_REPAIR_DELAY_MS, fenceGen } from "./members.ts";
import { emberWorkspace } from "./shard-facade.ts";
import { run, touchDevice, workspaceLimits, type MutateResult } from "./workspace.ts";

/**
 * What `devices:register` answers: `DeviceRegisterResult`, or `gone` with the member fence (the member's tombstone stands:
 * the Worker checks D1 and calls again with `memberGen`), or `forbidden` with `heldBy`, the session another member last registered this
 * phone with (the Worker checks it in D1 and calls again with `free` when it is over).
 */
export type DeviceRegisterAnswer =
  | DeviceRegisterResult
  | { ok: false; code: "gone"; gen: number }
  | { ok: false; code: "forbidden"; heldBy?: string };

export const testTarget = internalMutationGeneric({
  args: { workspaceId: v.string(), user: v.string(), session: v.string(), id: v.string() },
  handler: (ctx, { workspaceId, user, session, id }) => {
    const { shard } = emberWorkspace(ctx as MutationCtx);
    if (shard.workspace() !== workspaceId) return null;
    const device = shard.store.get("devices", id);
    return sessionTarget(device, user, session);
  },
});

function runIn(
  ctx: MutationCtx,
  store: EmberStore<BrigadeTables>,
  registry: typeof mutations | typeof serverMutations,
  name: string,
  args: unknown,
  actor: Actor,
): MutateResult {
  return run(ctx, registry, name, args, () => actor, workspaceLimits(), store);
}

/**
 * `device.register` as the member, as `WorkspaceDO.registerDevice` runs it once the Worker caught up the ended
 * sessions: with `resetAt`, the member's devices from before their password reset come off first (`device.signOut`);
 * with `free`, the phone comes off the member who last registered it with that session (over, as D1 said at
 * `free.before`), unless they registered it again since; then `device.register`, and `device.touch` when it went
 * through or changed nothing (`conflict`). `memberGen`: the Worker found them in D1 despite a tombstone (re-added) after
 * the shard answered `gone` with that member fence (`member_fence`): the tombstone is dropped only while no member
 * change came in since (their copy comes back with the `member.add` of the acceptance that put them back in D1), else
 * it is `gone` again. A shard that serves another workspace, or none yet, answers `not_found`.
 */
export const register = internalMutationGeneric({
  args: {
    workspaceId: v.string(),
    actor: v.unsafeAny(),
    args: v.unsafeAny(),
    resetAt: v.optional(v.number()),
    sessionId: v.optional(v.string()),
    memberGen: v.optional(v.number()),
    free: v.optional(v.object({ sessionId: v.string(), before: v.number() })),
  },
  handler: (
    ctx,
    input: {
      workspaceId: string;
      actor: Actor;
      args: Record<string, unknown>;
      resetAt?: number;
      sessionId?: string;
      memberGen?: number;
      free?: { sessionId: string; before: number };
    },
  ): DeviceRegisterAnswer => {
    const c = ctx as MutationCtx;
    const { shard } = emberWorkspace(c);
    if (shard.workspace() !== input.workspaceId) return { ok: false, code: "not_found" };
    const { actor, args } = input;
    if (shard.gone(actor.id, c.now)) {
      // The member fence as the Worker read D1 after it: a member change since (a removal again) makes that read
      // no proof, whatever the clocks say.
      const gen = fenceGen(c.db);
      if (input.memberGen !== gen) return { ok: false, code: "gone", gen };
      c.sql.exec("delete from member_gone where user_id = ?", actor.id);
    }
    const store = shard.store;
    const id = typeof args.id === "string" ? args.id : undefined;
    // A phone left registered to this member from before their password reset (`WorkspaceDO.signOutStale`).
    if (
      input.resetAt !== undefined &&
      store
        .scan("devices")
        .some((device) => device.userId === actor.id && device.updatedAt < input.resetAt!)
    ) {
      const out = runIn(
        c,
        store,
        serverMutations,
        "device.signOut",
        { userId: actor.id, before: input.resetAt },
        ACCOUNT_ACTOR,
      );
      shard.check();
      if (!out.ok && out.error.code !== "conflict") {
        // As `WorkspaceDO.signOutStale`: the member repair's reconcile drops them instead (`resetAt` from D1).
        c.scheduler.runAfter(EMBER_MEMBER_REPAIR_DELAY_MS, "members:repair", {
          workspaceId: input.workspaceId,
        });
        return { ok: false, code: "internal" };
      }
    }
    // Another member's phone whose session is over (`WorkspaceDO.freeDevice`).
    if (input.free && id !== undefined) {
      const device = store.get("devices", id);
      if (device && device.userId !== actor.id && device.sessionId === input.free.sessionId) {
        const out = runIn(
          c,
          store,
          serverMutations,
          "device.signOut",
          { userId: device.userId, deviceId: id, before: input.free.before },
          ACCOUNT_ACTOR,
        );
        shard.check();
        if (!out.ok && out.error.code !== "conflict") return { ok: false, code: "unavailable" };
      }
    }
    const out = runIn(c, store, mutations, "device.register", args, actor);
    shard.check();
    if (!out.ok && out.error.code !== "conflict") {
      if (out.error.code === "forbidden" && id !== undefined) {
        const held = store.get("devices", id);
        return held && held.userId !== actor.id && held.sessionId !== undefined
          ? { ok: false, code: "forbidden", heldBy: held.sessionId }
          : { ok: false, code: "forbidden" };
      }
      return { ok: false, code: out.error.code };
    }
    // Not done, a later sweep acting on a sign-out from before now could drop the phone just registered again.
    const touched = touchDevice(c, actor, args.id, input.sessionId, store);
    shard.check();
    if (!touched) return { ok: false, code: "unavailable" };
    return out.ok ? { ok: true } : { ok: false, code: "conflict" };
  },
});
