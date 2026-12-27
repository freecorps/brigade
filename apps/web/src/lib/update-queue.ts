import { can, type Role } from "@freecorps/brigade-schema";
import {
  checkUpdate,
  MAX_PENDING_MUTATIONS,
  RESTORE_CLOCK_SLACK_MS,
} from "@freecorps/brigade-sync";
import {
  emberShard,
  WORKSPACE_MUTATE,
  type PendingMutationRecord,
  type PendingStorage,
} from "@freecorps/brigade-sync/ember";

export const UPDATE_TTL = 24 * 60 * 60 * 1000;
const prefix = "brigade-updates:";
export type Scope = { userId: string; sessionId: string; workspaceId: string; role: Role };
export type UpdateState = "queued" | "temporary" | "expired" | "refused" | "confirmed";

export function clearUpdates(storage: Storage | undefined) {
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) storage.removeItem(key);
    }
  } catch {
    // Browser storage may be disabled.
  }
}

function eligible(record: PendingMutationRecord, shard: string) {
  if (
    !record ||
    record.shard !== shard ||
    record.fn !== WORKSPACE_MUTATE ||
    typeof record.mid !== "string" ||
    !record.mid ||
    !Number.isFinite(record.createdAt) ||
    record.args?.name !== "incident.postUpdate"
  )
    return false;
  const args = record.args.args as { id?: string; body?: string } | null;
  return (
    typeof args?.id === "string" &&
    typeof args.body === "string" &&
    checkUpdate(args.id, args.body).ok
  );
}

/** One queue per signed-in session and workspace. Ember owns the original mid and the send order. */
export function updateQueue(
  storage: Storage | undefined,
  clientId: string,
  scope: Scope,
  now = Date.now,
) {
  const { workspaceId, sessionId, userId, role } = scope;
  const key = prefix + JSON.stringify([clientId, userId, sessionId, workspaceId]);
  const shard = emberShard(workspaceId);
  const records = new Map<string, PendingMutationRecord>();
  const listeners = new Set<() => void>();
  let state: UpdateState | undefined;
  let failure: UpdateState | undefined;
  let closed = false;
  function show(next?: UpdateState) {
    if (closed) return;
    state = next;
    for (const listener of listeners) listener();
  }
  function save() {
    if (closed || !storage) return false;
    try {
      if (records.size) storage.setItem(key, JSON.stringify([...records.values()]));
      else storage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  const pending: PendingStorage = {
    getClientId: () => clientId,
    setClientId: () => {},
    // The queue is one user's. Without this Ember drops, after a reload, an update made before the first token.
    getLastUser: () => ({ subject: userId }),
    load() {
      if (closed) return [];
      let saved: unknown;
      try {
        saved = JSON.parse(storage?.getItem(key) ?? "[]");
      } catch {
        show("temporary");
        return [];
      }
      if (!Array.isArray(saved)) {
        show("refused");
        return [];
      }
      for (const record of saved as PendingMutationRecord[]) {
        if (
          !eligible(record, shard) ||
          !can(role, "incident:update") ||
          records.size >= MAX_PENDING_MUTATIONS
        ) {
          failure = "refused";
          continue;
        }
        const age = now() - record.createdAt;
        if (age > UPDATE_TTL || age < -RESTORE_CLOCK_SLACK_MS) {
          failure = "expired";
          continue;
        }
        records.set(record.mid, record);
      }
      if (saved.length) {
        save();
        show(failure ?? "queued");
      }
      return [...records.values()];
    },
    put(record) {
      if (closed || !eligible(record, shard)) return;
      records.set(record.mid, record);
      show(save() ? "queued" : "temporary");
    },
    remove(mid) {
      if (closed || !records.delete(mid)) return;
      // Ember may forget its deduplication result after we acknowledge removal.
      if (!save() && storage) throw new Error("Could not clear saved update");
      if (!records.size && (state === "queued" || state === "temporary")) show(failure);
    },
  };
  return {
    pending,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    settle(ok: boolean) {
      if (!ok) failure = "refused";
      show(failure ?? (records.size > 1 ? "queued" : "confirmed"));
    },
    close() {
      closed = true;
      listeners.clear();
    },
  };
}
export type UpdateQueue = ReturnType<typeof updateQueue>;
