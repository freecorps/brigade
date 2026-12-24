// RFC 0004: reserve an id and a membership slot before the RPC. From dispatch onwards the only safe
// direction is forward: a rejected promise can mean workspace.created is already in the outbox.
import type { Locale } from "@freecorps/brigade-i18n";
import { authId, WORKSPACE_LIMIT } from "./auth.ts";
import { provisionWorkspace, type ProvisionEnv } from "./ember-invitations.ts";

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

type Intent = {
  id: string;
  name: string;
  locale: Locale;
  ownerId: string;
  engine: "brigade" | "ember";
  created: number;
  ready: number;
};

type CreatedWorkspace =
  | { ok: true; id: string; name: string }
  | { ok: false; code: "workspace_limit" | "request_conflict" | "provision_pending" };

export async function createWorkspaceInD1(
  env: ProvisionEnv,
  owner: { id: string; locale: Locale },
  name: string,
  key: string | null,
): Promise<CreatedWorkspace> {
  const now = Date.now();
  const id = authId("organization", now, randomBytes);
  // A sweep can complete between a 503 and a retry from a client without a key.
  const requestKey = key ? "key:" + key : "pending:" + name;
  const engine = env.NEW_WORKSPACE_ENGINE === "ember" ? "ember" : "brigade";
  const [, , selected] = await env.DB.batch<Intent>([
    env.DB.prepare(
      `update workspace_provision set requestKey = 'done:' || id
       where ownerId = ? and requestKey = ? and requestKey like 'pending:%'
         and ready = 1 and attempted < ?`,
    ).bind(owner.id, requestKey, now - 10 * 60_000),
    env.DB.prepare(
      `insert into workspace_provision (id, ownerId, name, locale, engine, requestKey, created, attempted)
       select ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7
       where (select count(*) from member where "userId" = ?2)
           + (select count(*) from workspace_provision where ownerId = ?2 and ready = 0) < ?8
       on conflict (ownerId, requestKey) do nothing`,
    ).bind(id, owner.id, name, owner.locale, engine, requestKey, now, WORKSPACE_LIMIT),
    env.DB.prepare(`select * from workspace_provision where ownerId = ? and requestKey = ?`).bind(
      owner.id,
      requestKey,
    ),
  ]);
  const intent = selected?.results[0];
  if (!intent) return { ok: false, code: "workspace_limit" };
  if (intent.name !== name) return { ok: false, code: "request_conflict" };
  if (!intent.ready) return finish(env, intent);
  // A replay after leaving must never recreate membership.
  const member = await env.DB.prepare(
    `select 1 from member where "organizationId" = ? and "userId" = ?`,
  )
    .bind(intent.id, owner.id)
    .first();
  return member ? { ok: true, id: intent.id, name } : { ok: false, code: "request_conflict" };
}

async function finish(env: ProvisionEnv, intent: Intent): Promise<CreatedWorkspace> {
  const { id, name, ownerId, locale, created, engine } = intent;
  try {
    if (engine === "ember" && !env.SHARD) throw new Error("missing shard binding");
    const result = await provisionWorkspace(
      { ...env, NEW_WORKSPACE_ENGINE: engine },
      { id, name, locale },
      { kind: "user", id: ownerId, role: "owner" },
    );
    if (!result.ok) throw new Error(result.code);
    const at = new Date(created).toISOString();
    // Each statement is gated by the same pending row. A concurrent retry can publish only once.
    const db = env.DB;
    await db.batch([
      db
        .prepare(`insert into organization (id, name, slug, "createdAt")
        select id, name, 'ws-' || id, ? from workspace_provision where id = ? and ready = 0`)
        .bind(at, id),
      db
        .prepare(`insert into member (id, "organizationId", "userId", role, "createdAt")
        select ?, id, ownerId, 'owner', ? from workspace_provision where id = ? and ready = 0`)
        .bind(authId("member", created, randomBytes), at, id),
      db
        .prepare(`update workspace_provision set ready = 1,
        requestKey = case when requestKey like 'pending:%' and attempted = created
                         then 'done:' || id else requestKey end,
        attempted = ?
        where id = ? and ready = 0`)
        .bind(Date.now(), id),
    ]);
    return { ok: true, id, name };
  } catch {
    console.error(
      JSON.stringify({ message: "workspace provisioning pending", workspace: id, engine }),
    );
    return { ok: false, code: "provision_pending" };
  }
}

/** Move the oldest ten to the back before trying, so a failing shard cannot starve later ones. */
export async function recoverWorkspaces(env: ProvisionEnv, now: number): Promise<void> {
  const { results } = await env.DB.prepare(
    `update workspace_provision set attempted = ?
     where id in (select id from workspace_provision where ready = 0 and attempted < ?
                  order by attempted limit 10) returning *`,
  )
    .bind(now, now - 60_000)
    .all<Intent>();
  for (const intent of results) await finish(env, intent);
}
