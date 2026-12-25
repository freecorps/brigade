import { createBrowserEmberClient, sessionStorageOrUndefined } from "@/lib/sync";
import { clearUpdates, type Scope } from "@/lib/update-queue";

const clients = new Map<string, ReturnType<typeof createBrowserEmberClient>>();
export function forgetClient() {
  for (const { queue, client } of clients.values()) {
    queue.close();
    client.close();
  }
  clients.clear();
  clearUpdates(sessionStorageOrUndefined());
}

/** A role change rechecks saved work. A different session cannot inherit cached rows or pending updates. */
export function workspaceClient(scope: Scope) {
  for (const { scope: previous } of clients.values()) {
    if (previous.sessionId !== scope.sessionId || previous.userId !== scope.userId) {
      forgetClient();
      break;
    }
  }
  const current = clients.get(scope.workspaceId);
  if (current?.scope.role === scope.role) return current;
  current?.queue.close();
  current?.client.close();
  const next = createBrowserEmberClient(scope);
  clients.set(scope.workspaceId, next);
  return next;
}
