import { expect, test, vi } from "vite-plus/test";
import { newId } from "@freecorps/brigade-schema";
import { createEmberSyncClient } from "@freecorps/brigade-sync/ember";
import { updateQueue, UPDATE_TTL, clearUpdates, type Scope } from "../src/lib/update-queue";

const scope: Scope = { userId: "ana", workspaceId: "acme", sessionId: "s", role: "responder" };
const now = Date.now();
const update = {
  mid: "original",
  shard: "workspace:acme",
  fn: "workspace:mutate",
  createdAt: now,
  args: {
    name: "incident.postUpdate",
    args: { id: newId("inc", now, (n) => new Uint8Array(n)), body: "Checking" },
  },
};
function tab(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
    key: (index) => [...entries.keys()][index] ?? null,
  };
}
test("only text updates survive reload under their original account, session, workspace and client", async () => {
  const store = tab();
  const first = updateQueue(store, "tab", scope);
  await first.pending.put(update);
  await first.pending.put({
    ...update,
    mid: "ack",
    args: { name: "incident.ack", args: { id: update.args.args.id } },
  });
  expect(first.snapshot()).toBe("queued");
  first.close();
  for (const different of [{ userId: "bia" }, { workspaceId: "elsewhere" }, { sessionId: "new" }])
    expect(await updateQueue(store, "tab", { ...scope, ...different }).pending.load()).toEqual([]);
  expect(await updateQueue(store, "next", scope).pending.load()).toEqual([]);
  const again = updateQueue(store, "tab", scope);
  expect(await again.pending.load()).toEqual([update]);
  await again.pending.remove(update.mid);
  again.settle(true);
  expect(again.snapshot()).toBe("confirmed");
  expect(store.length).toBe(0);
});
test("expired updates, role loss, sign-out and unavailable storage", async () => {
  const store = tab();
  const queue = updateQueue(store, "tab", scope);
  await queue.pending.put(update);
  const stale = updateQueue(store, "tab", scope, () => now + UPDATE_TTL + 1);
  expect(await stale.pending.load()).toEqual([]);
  expect(stale.snapshot()).toBe("expired");
  await queue.pending.put(update);
  const denied = updateQueue(store, "tab", { ...scope, role: "viewer" });
  expect(await denied.pending.load()).toEqual([]);
  expect(denied.snapshot()).toBe("refused");
  await queue.pending.put(update);
  store.setItem("other", "safe");
  clearUpdates(store);
  expect(store.length).toBe(1);
  store.setItem = () => {
    throw new Error("quota");
  };
  await queue.pending.put(update);
  expect(queue.snapshot()).toBe("temporary");
});
test("an update written before the first token is kept as this user's", async () => {
  const store = tab();
  const queue = updateQueue(store, "tab", scope);
  const sync = createEmberSyncClient({
    url: "http://brigade.test/api/ember",
    token: () => new Promise<string>(() => {}),
    actor: { kind: "user", id: scope.userId, role: scope.role },
    clientId: "tab",
    storage: () => queue.pending,
    WebSocket: class {} as never,
    connectivity: null,
    onWarning: () => {},
  });
  void sync.mutate(scope.workspaceId, "incident.postUpdate", update.args.args);
  // `lastUser: null` is a change of nobody's, which Ember drops after a reload.
  await vi.waitFor(async () =>
    expect(await updateQueue(store, "tab", scope).pending.load()).toMatchObject([
      { args: update.args, lastUser: { subject: scope.userId } },
    ]),
  );
  queue.close();
  sync.close();
});
