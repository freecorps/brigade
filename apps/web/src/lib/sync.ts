import { updateQueue, type Scope } from "./update-queue";
// The dashboard's sync client (RFC 0016 step 5): Ember's, one per tab, on the same origin as the page. The web Worker
// forwards `/api/ember/*` to the API Worker, and `/api/ember-token/<workspace>` mints the token for its shard.
import { newId } from "@freecorps/brigade-schema";
import { TOKEN } from "@freecorps/brigade-sync";
import { createEmberSyncClient } from "@freecorps/brigade-sync/ember";

export const CLIENT_ID_STORAGE_KEY = "brigade-sync-client";

/** A stable id for the tab and the shard's deduplication key. */
export function tabClientId(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  create: () => string,
): string {
  try {
    const stored = storage?.getItem(CLIENT_ID_STORAGE_KEY);
    if (stored && TOKEN.test(stored)) return stored;
  } catch {
    // Storage unavailable: a fresh id for this page load.
  }
  const id = create();
  try {
    storage?.setItem(CLIENT_ID_STORAGE_KEY, id);
  } catch {
    // Not kept: the next reload gets another id, which only loses de-duplication across that reload.
  }
  return id;
}

export function sessionStorageOrUndefined(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function browserClientId(): string {
  return tabClientId(sessionStorageOrUndefined(), () =>
    newId("cli", Date.now(), (length) => crypto.getRandomValues(new Uint8Array(length))),
  );
}

type Minted = { token: string; expiresAt: number };

/**
 * A fresh Ember token for `workspaceId` (`POST /api/ember-token/:workspace`), or null when signed out or not a member
 * (401, 403): the client then stops asking until its next connect, and the session gate shows why.
 */
export async function emberToken(
  workspaceId: string,
  fetchImpl: typeof fetch = fetch,
  sessionId?: string,
): Promise<string | null> {
  const response = await fetchImpl(`/api/ember-token/${encodeURIComponent(workspaceId)}`, {
    method: "POST",
    ...(sessionId ? { headers: { "X-Brigade-Session": sessionId } } : {}),
    credentials: "same-origin",
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`Ember token: ${response.status}`);
  const minted = (await response.json().catch(() => null)) as Partial<Minted> | null;
  if (typeof minted?.token !== "string") throw new Error("Ember token: no token in the answer");
  return minted.token;
}

/** The dashboard's client, on the same origin (`/api/ember/ws`). */
export function createBrowserEmberClient(scope: Scope) {
  const clientId = browserClientId();
  const queue = updateQueue(sessionStorageOrUndefined(), clientId, scope);
  const client = createEmberSyncClient({
    url: () => window.location.origin + "/api/ember",
    token: (workspaceId) => emberToken(workspaceId, fetch, scope.sessionId),
    actor: { kind: "user", id: scope.userId, role: scope.role },
    clientId,
    storage: (workspaceId) => (workspaceId === scope.workspaceId ? queue.pending : undefined),
    onRestoredOutcome: (_workspace, _record, result) => queue.settle(result.ok),
    confirmAck: true,
  });
  return { client, queue, scope };
}
