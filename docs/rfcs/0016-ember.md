# RFC 0016 — Brigade on Ember

- Status: Draft

## Problem

Brigade built its own real-time engine on Durable Objects (RFC 0004, "Brigade Sync"), its own transactional outbox and
Queue consumer (RFC 0005), its own push relay (RFC 0006, RFC 0015) and its own monitoring placement (RFC 0007). Freecorps
has since built [Ember](https://github.com/freecorps/ember) ("Convex on Cloudflare", MIT, `@freecorps/ember-*` on npm):
typed shards on Durable Objects with reactive queries, optimistic mutations, a scheduler, components, Better Auth,
files and direct APNs/FCM push with end-to-end encrypted envelopes, much of it modelled on what Brigade learned. Two
goals follow:

1. **Brigade becomes the real-world notification-delivery example for Ember.** Brigade already has an App ID with push,
   Critical Alerts and an App Group, an APNs key, a Firebase project, a dev, staging and production environment and an
   app in TestFlight, so it is where Ember's direct push transport (Ember plan R12: a real `.p8`, delivery, topic rules,
   provider-token reuse, FCM on a real Android phone) gets proven.
2. **Brigade moves onto Ember**, so the engine, scheduler, outbox and transport are maintained once, in an MIT project,
   and Brigade keeps only its domain.

Brigade is a paging product. The migration is acceptable only if no step can stop someone from being paged: every
step keeps a fallback and a test (AGENTS.md), and the old path stays deployable until the new one has run in production.

## What does not change

- **The rules.** The server is the authority: every write is a named mutation with RBAC (RFC 0004). Every state change
  emits an event atomically with it (RFC 0005). Paging paths have a fallback and a test. `packages/*` stay MIT; apps
  stay AGPL (RFC 0009).
- **The licence boundary, in both directions.** Brigade depends on Ember from npm; nothing from Brigade's AGPL apps is
  copied into Ember. A gap found here is described in Ember's terms (what, why, a proposed API) and built there
  clean-room (section "Ember gaps").
- **The public contract.** `docs/api/openapi.json`, the SDK, webhooks, the status page and the Slack app keep their
  shapes. What runs behind a route changes; the route does not.
- **The paging semantics of RFC 0006** (who is paged, escalation, fallbacks, delivery rows, receipts, held pushes,
  Critical Alerts, calls) and the sealed envelope the phones open (RFC 0006 "Encryption", RFC 0015 section 4). The
  apps in the field keep working against every instance they talk to, migrated or not.

## Map

| Brigade today                                                        | On Ember                                                                                                                                                       | When      |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Relay and API's APNs/FCM code (provider token, OAuth, error mapping) | `@freecorps/ember-push`'s transport, Brigade's payload and envelope unchanged ("Push")                                                                         | Step 1    |
| Relay hop for an instance that holds the app's credentials           | The API sends directly through the same transport; the relay is its fallback                                                                                   | Step 2    |
| `WorkspaceDO` (`store_rows`, change log, version, epoch)             | An Ember shard kind `workspace`, keyed by the workspace id, typed tables from `packages/schema` `TABLES`                                                       | Steps 3–5 |
| Named mutations (`packages/schema` `defineMutation`, `runMutation`)  | Ember `mutation`s that call the same `apply` over an Ember-backed `Store`, the actor from `ctx.auth` and the shard's member row                                | Step 3    |
| Named queries (`defineQuery`, one table, `filter`/`sort`)            | Ember `query`s over `withIndex`, the same rows and permission check                                                                                            | Step 3    |
| Brigade Sync protocol and client (`packages/sync`)                   | Ember's protocol and `@freecorps/ember-client` / `-react` / `-react-native`; `packages/sync` keeps the pure parts (`whyPaged`, timeline folding)               | Steps 4–5 |
| Outbox → `brigade-events` Queue → consumer; `page_pending` fallback  | Scheduler jobs written in the mutation's transaction; pages delivered from the shard's alarm when the Queue stalls ("Events")                                  | Step 3    |
| Escalation timers on the shard's alarm                               | Scheduler jobs (`ctx.scheduler.runAt`), one per level, de-duplicated by the run and its step                                                                   | Step 3    |
| Better Auth on D1 (sessions, organizations, rate limits)             | **Kept on D1** for now; Ember's `ctx.auth` verifies a short-lived JWT minted from the D1 session ("Auth")                                                      | Step 3    |
| `ProbeDO` × regions, `WatchdogDO`, Worker Cron Triggers              | Probes as an Ember shard kind with a per-key location hint (gap), per workspace on its `workspace.engine`; the watchdog **stays outside Ember** ("Monitoring") | Step 6    |
| `status-edge`, KV `STATUS` snapshot, `StatusPages` entrypoint        | Unchanged; the snapshot push becomes a scheduler job of the workspace shard                                                                                    | Step 6    |
| Slack Worker and the `SlackBridge` entrypoint                        | Unchanged; the bridge's methods call the shard's Ember functions as the Slack actor                                                                            | Step 6    |
| D1 (members, invitations, cross-workspace reads, `session_end`)      | Unchanged                                                                                                                                                      | —         |

The steps are under "Order of work". Each is its own PR or stack, green on its own, and the old path is removed only
in the last step.

## Push

### What Ember's push gives, and what a page needs that it does not have yet

`@freecorps/ember-push` sends straight to APNs (ES256 provider token, reused 40 minutes, shared by concurrent sends,
signed again after `ExpiredProviderToken`) and FCM HTTP v1 (an RS256 service-account assertion exchanged for an access
token, kept until 5 minutes before it expires, concurrent exchanges shared). Its behaviour was modelled on Brigade's
relay as RFC 0006 describes it. Its higher layers (`sendApns`, `sendFcm`, `sendToDevices`, the `push` component) build
the payload themselves: an `ember` envelope sealed under Ember's own HPKE `info`, with `{ title, subtitle, body, data }`
inside. A Brigade page cannot go out through them today:

- the phones in the field (iOS Notification Service Extension, Android `FirebaseMessagingService`) open Brigade's
  envelope under `brigade`, version 1 or 2, with Brigade's `info` and plaintext (`iat`, `exp`, `origin`, `urgency`,
  the receipt token, RFC 0015 section 4); changing the format means a new app build on every phone and breaks every
  instance not yet updated (RFC 0015: one store app for every instance);
- a Critical Alert needs `sound: { critical: 1, name, volume }`, which `PushMessage.sound` cannot carry;
- an Android page is a data message with Brigade's keys (`v`, `k`, `enc`, `ct`, `kind`, `urgency`, `callId`, `tag`)
  that the native service reads before JavaScript loads;
- a call is a VoIP push whose body is `{ call: { id }, brigade }` (RFC 0010).

**Decision.** Brigade uses Ember's push as a **transport**: the credential layer (`apnsProviderToken`,
`clearApnsTokenCache`, `fcmAccessToken`, `clearFcmTokenCache`) and Ember's error vocabulary where it applies, around
Brigade's own payload builders. The envelope, the payloads, the phones and the NSE do not change, so the app already
on a phone receives and decrypts a page sent this way. The higher layers become usable once Ember takes an app-owned
payload (gap G1); until then the component is not on the paging path.

### Step 1: the relay sends through Ember's transport (built)

`apps/relay` gets its APNs provider token from `apnsProviderToken` and its FCM access tokens from `fcmAccessToken`
(`retries: 0`, the relay's own `fetch` and its 4 s exchange deadline), in place of its `ApnsTokenCache` and
`GoogleTokenCache` (`apps/relay/src/provider-tokens.ts`). Everything else is as RFC 0006 says: the same `/send`,
`/v1/send` and deep health, the same answers, timeouts and logs. It needs no new secret: the relay already holds
`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID` and `FCM_SERVICE_ACCOUNT`, so deploying it to `dev` exercises Ember's
transport with the real `.p8` and service account, which is Ember's R12 (section "Real-device check").

- **Provider tokens.** Reused for 40 minutes per isolate and per key (team, key id, key text), shared by concurrent
  signings. `ExpiredProviderToken` signs a new one only if the cached token is still the one that was refused, so
  concurrent sends that saw it refresh once, and the instance retries the page. A key no signer can import is
  `500 relay_misconfigured`, as before.
- **Access tokens.** Reused until 5 minutes before they expire, one exchange at a time. An exchange Google refuses
  (4xx but 429) is `500 relay_misconfigured`; anything else (unreachable, 5xx, 429, past the 4 s) is `502
  fcm_unreachable`, retried by the instance, as before. A 401 from FCM fetches a new token unless another send already
  did, and sends once more within the call's 9 s.
- **Fallback (paging path).** The relay's own signers stay. When APNs refuses a token Ember signed as
  `InvalidProviderToken`, when Ember cannot import the key, or when Google refuses Ember's assertion (or Ember's
  exchange fails in any way but Google being out of reach), the same send (not the deep health check, which keeps a
  cache of its own for Google) goes again at once with the relay's own signer. If that one can sign, the isolate keeps
  to it for at least an hour, and goes back to Ember's only once the relay's APNs token is due for renewal anyway, so
  the two signers never make two token updates on one key within APNs' 20 minutes (`TooManyProviderTokenUpdates`). If
  the relay's own signer cannot read the key either, or APNs refuses its token too, nothing switches and the answer
  is as before. Logged as `Ember's push transport was refused`, and every `APNs response` line names its `signer`.
  Removed in step 8, once Ember's tokens have run in production.
- **Tests.** The relay's suites (fake APNs, fake Google token endpoint and FCM) run unchanged against Ember's code;
  `apps/relay/test/provider-tokens.test.ts` checks the tokens (verifiable with the keys, reused, one signing for
  concurrent sends), the fallback, its stickiness and the way back, a key only Ember can read, both signers refused,
  the expired-token rule, a refused access token never reused, and the deep health check's fallback.

### Step 2: the instance sends directly, the relay as fallback (built, off until configured)

For an instance that holds the app's credentials (Freecorps' hosted instance, or a company with its own build, RFC
0015 "Your own relay"), the relay is a hop that can fail on its own. The API has a third route next to `/send` and
`/v1/send` (`apps/api/src/notify.ts` `RelayRoutes`): `direct` (`apps/api/src/direct-push.ts`), which runs the relay's
own `/send` code in the notifier's invocation (`sendBody`, exported by `apps/relay` as `@freecorps/brigade-relay/send`:
the same validation, payloads and envelopes, Ember's transport for the tokens, the same answers), so the rest of the
notifier (refusals, retries, the Critical Alert fallback, calls, delivery rows) reads a direct send exactly as a
relay's. It is on when the API Worker has `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC` (the relay's
names), and taken for a device with a raw token; Android goes direct only with `FCM_SERVICE_ACCOUNT` too.

- **Fallback, per device, inside the route.** A direct send settles by itself only when the provider took it or said
  the device's token is gone (`BadDeviceToken`, `Unregistered`, `410`, FCM's `UNREGISTERED`, or a token FCM marks
  done): then the device is dropped and the page retried, as today. Anything else (a key APNs refuses, APNs or Google
  out of reach or slower than `DIRECT_BUDGET_MS`, 6 s, 5xx, 429, a body refused, a topic or Firebase project that is
  not the app's) goes to the relay's `/send` with the same body in the same attempt, and the relay's answer is the
  route's; when that fails too, or there is no `/send`, the device's relay handle takes it, as before direct sends.
  Answers the instance gave itself carry `Brigade-Sent-By: direct`, and on those a `DeviceTokenNotForTopic` never
  drops a device (a mistyped `APNS_TOPIC` would otherwise drop every phone): with nothing to fall back on it is a
  failure on the timeline (`apns_refused`). An Android phone on an instance without a Firebase service account goes
  straight to the relay. A device with only a relay handle (RFC 0015) always goes through the relay. An instance with
  no relay at all pages directly, with the instance's own retries as its only fallback, as a relay-only instance has
  today. A send that runs past the budget may still reach the phone and the relay's copy follows it: the page's
  collapse id (a call's id) makes it replace it rather than stack.
- **Tests.** `apps/api/test/direct-push.test.ts`: a page reaches APNs from the instance with the envelope the phone
  opens and never the relay; a refused key, APNs out of reach and a wrong topic page through the relay with the same
  envelope and drop no phone; APNs that never answers hands over within the budget; a token gone is settled directly;
  without a relay, a wrong topic keeps the phone and a gone token drops it; a Critical Alert goes direct; Android
  without the service account, and an instance without all four secrets, page through the relay as before; an
  instance without a relay retries. Not covered yet: calls and the handle fallback through the direct route. The relay's suites
  run the same `sendBody`.
- **The watchdog** (built). Each beat (RFC 0007 "Watching the watcher") also proves the instance's own key when direct
  sends are on (`directHealth`, the relay's deep check run with the API's secrets): APNs takes the provider token on a
  device that cannot exist, and Google gives the service account a token. A failure (a refused key at once, a slow
  answer from the third beat in a row) is listed as `direct_apns_failing` / `direct_fcm_failing` in
  `GET /health/paging` and emailed to the operators, but never degrades the status or stops the dead-man ping: pages
  still go out, through the relay. Production has had the secrets since 2026-11-08 (Q34).
- **Secrets.** The API Worker's secrets cannot be read from the relay's (Worker secrets are write-only), so they are
  set from the owner's copy of the files: on `brigade-api-dev` for the real-device check (section "Real-device check"),
  and on production (`brigade-api`) on 2026-11-08, from the production relay's own copy. An instance without them
  pages through the relay as before.

### The push component, later

Brigade's device registry (`device.register` and its rules: ten per member, sessions, `taken`, password resets,
removal watch, summaries) and its delivery ledger are domain rules, not a generic registry: they stay Brigade's
tables in its workspace shard (step 3), with Ember's transport underneath. The component's job model (send
enqueued atomically from a mutation, delivered by a job) is what step 3 builds for pages anyway, with a fallback the
component does not have (G2). Revisit once G1 and G2 are in Ember.

## Data and sync

### The workspace shard

`WorkspaceDO` becomes an Ember shard kind `workspace` (`defineShard({ key: v.string() })`, the key the workspace id),
and its tables are Ember tables (`defineTable`) generated from `packages/schema` `TABLES` (the synced ones and the
server-only ones: `devices`, `counters`, `receipt_key`, …) with Brigade's own `id` as a field and an index (Ember's
`_id` is its own; client-made Brigade ids keep working). `packages/schema` gains an Ember-backed `Store` (`get`,
`insert`, `update`, `delete`, `scan`, `transaction`) over `ctx.db`, so **every mutation's `apply` runs unchanged**:

**The store (built).** `createEmberStore(ctx.db)` (`packages/schema/src/ember-store.ts`) keeps each row as
`{ id, data }`: Brigade's id, indexed `by_row_id` (Ember reserves `by_id`), and the row as JSON text, like
`store_rows` today, so no row Brigade has written is refused (Ember refuses `$`-prefixed field names) and adding a
field needs no Ember migration. It imports nothing from Ember (`ctx.db` is typed structurally), so the package stays
framework-light.

- **Rollback inside a mutation.** Ember's `ctx.db` has no savepoints, and `runMutation` undoes a failed `apply`
  without failing the Ember mutation that ran it. The store keeps an undo log (each write's row before it) and
  replays it backwards on a throw, nested as `transaction` requires; if replaying fails (Ember's write limit,
  say), the store refuses every later call and `undoFailure()` returns the error, which the handler rethrows so Ember
  rolls the whole mutation back rather than commit a half-undone one (`runMutation` alone would turn it into an
  `internal` result).
- **Ember's read limit.** Ember refuses a transaction that reads more than 16,384 rows, and Brigade's mutations scan
  tables and look rows up again and again (an `alert.ingest` of 50 alerts in a workspace with a few hundred alerts
  went past it). The store holds what one call has read and written, so in one mutation or query a scanned table is
  read from Ember once, a row once, and an id range once (a range inside one already read is not read again; one
  that only partly overlaps it is); that keeps every mutation of today's suite under the limit. A workspace with more than 16,384
  rows in a table some mutation scans needs that mutation's reads narrowed to an index first.
  Drafts on long timelines look up the first 50 and last 2,000 sequence numbers directly. The
  unpadded keys sort lexically. Date exports read 512 incident IDs and rows per transaction,
  filter on server declaration time, and sort at most 500 matches in the Worker before reserving
  a slot. Each page observes its own transaction. Concurrent declarations behind the cursor
  can appear on the next export. Read members and timelines in pages of 512, checking access
  each time and again when recording the file. The lower of the request's role and the
  shard's current copy applies. The Worker sorts each timeline by sequence. If its sequence changes or someone
  edits or redacts a timeline anywhere in the workspace, restart that incident once under the
  same reservation. A second change fails the build before storage. In a local test, exporting
  16,502 entries across a redaction read fewer than 540 documents in each transaction.
- **Tested on both stores.** `packages/schema`'s tests run twice: as they are, and with `createMemoryStore` backed by
  a real Ember shard engine (`vite.ember.config.ts`, on `node:sqlite`), so every mutation and query test runs its
  `apply` over Ember's `ctx.db` too.

**The functions (built, `apps/api/ember/`).** Brigade's registries stay the one list of mutations and queries, so
the shard exposes them by name rather than one Ember export each: `workspace:mutate({ name, args })` runs a client
mutation (`mutations`), the internal `workspace:serverMutate({ name, args, actor })` a server-only one
(`serverMutations`: provisioning, `member.sync`, monitor reports) with the actor the API resolved, and
`workspace:query({ name, args })` a named query. That is the shape of a Brigade Sync `mutate` frame and subscription,
which the adapter ("Clients") needs anyway.

- **Actor and RBAC.** The handler resolves the actor from `ctx.auth` and calls `runMutation`/`runQuery` with
  Brigade's `can(role, permission)` check, exactly as the shard does today. A member's role is the identity's `role`
  claim: D1's, as the auth hook checked it at admission and again on every token refresh ("Auth"), so at most 5
  minutes old, lowered to the shard's member copy as `WorkspaceDO.tokenActor` does, so a demotion the shard ran holds at once. (The shard's
  member row cannot be the source: a member's first `member.sync` runs before it exists, and the row is a copy of
  D1.) An API token's identity carries `kind: "token"` and its creator's role; its scopes, revocation and expiry come
  from its `api_tokens` row in the shard. System actors exist only through `serverMutate`. The instance's caps (`MAX_MONITORS`) reach mutations through `setWorkspaceLimits`, called once by the Worker's entry, since Ember mutations have no `env`.
- **Results are values.** `{ ok: true }` or `{ ok: false, error }` with Brigade's `MutationError` (`forbidden`,
  `conflict`, `invalid_args` with its issues, …), not thrown errors: Ember's wire carries a thrown error's code and
  message only, and a refused mutation has already written nothing (the store's undo log).
- **Determinism.** Brigade's mutations already take time from `ctx.now`; `ctx.now` comes from Ember's seeded clock.
- **Events.** `commit(events)` writes each event's `BrigadeEvent` envelope (the one `writeOutbox` builds, RFC 0005)
  to an `events` table in the mutation's transaction (built); scheduling its delivery is the next step (below). The
  rows go straight to `ctx.db`, outside the store's undo log, so a mutation whose events fail to write fails as a
  whole instead of committing them next to its rolled-back rows.
- **Queries.** Each `defineQuery` becomes an Ember `query` that reads its table through an index and keeps
  `filter`/`sort` in JavaScript (Brigade's tables are small per workspace); reactivity is Ember's read sets.
- **Restores.** Ember's bookmarks (`ember restore`) replace the epoch hook (RFC 0004 "Epoch"): Ember's protocol
  already resnapshots a client after a restore.

### Events and paging (the outbox)

Today a mutation writes its events to `outbox` and pages to `page_pending`; the alarm drains the outbox to the Queue
and sends a page the Queue has not brought within 60 s itself (RFC 0005 "A page the Queue does not bring"). On Ember a
mutation schedules `internal.notify.deliver({ event })` with `ctx.scheduler.runAfter(0, …)`, atomically. Ember sends an
action job to its `EMBER_ACTIONS` Queue and **deletes the job row as soon as the Queue accepted it**, so a Queue that
accepts and then stalls (seen in production: seven minutes, no error) loses the page until it recovers. That is not
acceptable for pages:

- **Pages keep their own lease.** A page's event also writes `page_pending` (a Brigade table) in the mutation, as
  today. `deliver` clears it only once **every push of the plan is settled**: sent, or written as undelivered in its
  delivery row (refused, no device, gone). That is stricter than RFC 0005's Queue path, which clears the row after
  `planPage`, and the same as its alarm path, which clears after the sends: an action that stops between the plan and
  a send leaves the lease, so nothing that wakes someone up depends on the action finishing. A mutation job scheduled
  60 s later (`ctx.scheduler.runAfter`) finds a lease still there and runs the page from the shard's alarm (Ember runs
  action jobs in the alarm when no Queue is bound; Brigade needs that per job, gap G2). Until G2, the page action is
  dispatched through `dispatchAction` with the shard-local path for page events.
- **The check repeats while the lease lasts.** The check job, in the same mutation that finds the lease still there,
  schedules the next check 60 s later, so a lease is never left without a durable job to look at it again: a run the
  check started that stops too (or skips a live claim whose action then stopped) is looked at once more a minute
  later, until every push is settled and `deliver` clears the lease. It ends as RFC 0005's alarm path does today:
  once the page went, or after `PAGE_LOCAL_TRIES` (3) local tries, left to the Queue's copy of the action job. Test:
  the claiming action stops after its claim and before its send, and the next check sends the push.
- **A second run while the first is still sending** (the 60 s check, a Queue redelivery) sends only what the first has
  not: before each push, `deliver` claims its delivery row (event id and device) for 30 s in a mutation, the way RFC
  0005's email ledger holds a send for 60 s. A run that finds a row sent skips it; one that finds a live claim skips it
  and leaves the lease, so the next check sees whether that push settled; one that finds an expired claim takes it
  over and sends. A page's collapse id (APNs) and tag (Android) are its incident (RFC 0006), so a send that went out
  just as its claim expired replaces the banner already on the phone: a repeat, never a missed page.
- **Everything else** (Slack, webhooks, email, status page snapshots) is an ordinary action job with Ember's retries.
- **Idempotency** stays Brigade's: the page ledger and the delivery rows de-duplicate by event id, so a job run twice
  pages nobody twice.

### Clients

The dashboard moves to `@freecorps/ember-react` (or `-react-query`) and the app to `@freecorps/ember-react-native`.
Brigade's optimistic updates run the same `apply` on the client today; Ember's client applies registered optimistic
updates to query results, and running mutations on the client is not in Ember yet (gap G5), so step 4 registers one
optimistic update per mutation that runs `apply` over the cached rows.

**Built (step 4).** `EmberSyncClient` (packages/sync/src/ember.ts, `@freecorps/brigade-sync/ember`) has the surface
the hooks use (`query`, `mutate`, `newId`, the connection state), over `@freecorps/ember-client`: a named query is a
subscription to `workspace:query`, a named mutation a call of `workspace:mutate`, with one Ember client per workspace
(a token is for one shard). Its optimistic update is the same for every mutation: Brigade's `apply` over the rows the
loaded queries hold, then every query on each written table evaluated again, with the actor and time of its first run
on every re-run, which is what `SyncClient` does over its confirmed rows. No card changes. The dashboard asks
`POST /api/ember-token/:workspace` before it opens a workspace: a token means Ember (and is the client's first one),
anything else (409 on `WorkspaceDO`, 404 on an instance from before Ember, an error) means Brigade Sync, which the
adapter serves for an Ember workspace too, so a failed probe never breaks the dashboard. A workspace turned back
answers the next token with 409 and the page reloads onto Brigade Sync. It is picked per workspace, not by `/config`,
because one instance can hold workspaces on both engines during a migration.

**The store app talks to many instances** (RFC 0015), some self-hosted and not migrated. So the app keeps the Brigade
Sync client for as long as supported instances run the old engine, and picks the client per workspace as the
dashboard does, not from `/config`: an instance holds workspaces on both engines while it migrates.

**Built (step 5).** The app (apps/mobile src/lib/engine.ts, src/lib/ember-client.ts) asks
`POST /api/ember-token/:workspace` with the session in the `Cookie` header before it opens a workspace. A token means
Ember's client, 409 or 404 (an instance from before Ember) Brigade Sync, and both are remembered per member and
workspace. With no answer (offline, a 5xx, 5 s without one), the engine last known is used, else Brigade Sync, so the
app opens offline on the client that holds its changes. It is the same `EmberSyncClient`, with
`@freecorps/ember-react-native`'s connectivity over `expo-network` and `AppState`; its sockets stay open in the
background, as Brigade Sync's do, because a call's "press 1" ack is sent from there. Unconfirmed changes stay in the
member's queue file (src/lib/ember-queue.ts) as Ember's `PendingStorage`, with the queue's client id. Its `load` waits
until the member's role is known, so restored changes are applied as that role, as with Brigade Sync. Changes Brigade
Sync kept are taken over with their mutation ids as Ember mids, the ids the adapter sends them with, so a change
Ember ran, through either client, is answered and not run again. A change that ran on `WorkspaceDO` before the switch
and whose answer was lost can still run once more on Ember, whichever client sends it: the switch copies rows, not
the DO's mutation results. A repeated declare is refused (`conflict`), and a repeated update adds a second timeline
entry. A workspace turned
back answers the next token with 409: the app closes Ember's client and opens the workspace again on Brigade Sync,
which sends what Ember's client kept, with the same ids. The one-shot clients that register or unregister the phone
in another workspace (an instance from before `POST /devices/register`, and a sign-out finished after the phone was
offline) ask the same way and open Ember's client for a workspace on Ember; without an answer they open Brigade Sync,
which the adapter serves. So an app with this build never needs the adapter for a workspace on Ember once it is
online.

**Ember only (step 5, 2026-11-09).** Every workspace on Brigade's own instances is on Ember, and no supported instance
runs the old engine (the owner: only Freecorps runs Brigade). The app's `0.2.0` build is the first with Ember's client,
and `/config`'s `minApp` is now `0.2.0`. So the app and the dashboard no longer pick a client: both open every
workspace on Ember's, with no probe, no remembered engine and no turn back. The app asks `POST /api/ember-token/:workspace`
once as a workspace opens, for the client's first token only (apps/mobile src/lib/ember-token.ts `primeToken`: none
on any failure, and then the client asks on connect); the client asks again per connect and refresh, a refused session
or membership (401, 403) being no token and anything else an error it retries. The dashboard asks only per connect and
refresh (apps/web src/lib/sync.ts `emberToken`). The one-shot clients are Ember's too. A queue Brigade Sync kept on a
phone that updated is still taken over by Ember's client with its ids (src/lib/queue-entries.ts). The Brigade Sync
clients are gone from both; the adapter below stays on the API until `WorkspaceDO`'s engine goes (#216).

**App versions that only speak Brigade Sync** stay installed on phones after a workspace moves, and they only know
how to reconnect and replay Brigade frames. So `/sync/:workspace` of a migrated workspace is served by a **Brigade Sync
adapter** on the Ember shard: it answers `hello`, `mutate` and the subscription frames of RFC 0004 by running the same
named mutations and queries as Ember functions and sending their results as Brigade `snapshot` and `patch` frames.
Both sides run the same `apply` and the same queries, so the adapter translates frames, not rules. It stays until
`/config`'s `minApp` is past the last release without the Ember client and no supported instance runs the old engine
(step 8); the adapter's tests are RFC 0004's protocol tests run against it.

## Auth

> Superseded by RFC 0017 (Q33 decided 2026-11-09) once its cutover runs: identity moves to Ember's `Auth` object,
> workspaces stay in D1. What follows is how it works until then.

**Decision: Better Auth stays on D1 for now**, and Ember's `ctx.auth` trusts it. Moving to Ember's `Auth` Durable
Object is possible later (Ember runs Better Auth too) but not part of this migration, because:

- Brigade's auth carries a lot of its own behaviour on D1 (RFC 0002 "Auth": per-address and per-IP limits in
  `rateLimit`, sign-up modes, the first owner, `session_end` and session hooks that sign phones out of every shard,
  takeovers, QR sign-in through the internal adapter, the Expo plugin, the organization plugin with most routes
  refused). Each would need re-testing on a new store at the same time as the engine changes under it.
- D1's `member` table answers the cross-workspace questions a shard cannot (which workspaces a user is in, device
  registration in every workspace at once); it stays either way.
- Moving the users and sessions table means either signing every phone out (and with it every page, RFC 0006) or a
  live session migration. Neither is worth doing in the same step as the engine.

**How.** The API mints a short-lived token for a caller it resolved as it resolves a sync upgrade (the session, or an
API token, then the member in D1): `POST /ember-token/:workspace` (src/ember.ts, src/ember-token.ts). It is an HS256
JWT signed with a key derived from `BETTER_AUTH_SECRET`, so an instance needs no new secret and no JWKS, and it
carries the user (`sub`), the one workspace it is for (`ws`: the shard refuses a token for another), the role, the
session id (`sid`, the id, never the token) and, for an API token, `kind: "token"`. Its `exp` is the earlier of 5
minutes and the session's own expiry, so a token never outlives its session and an admitted socket stops at the
session's expiry as RFC 0004 requires; a session already past its expiry gets no token. The clients send it in
Ember's `hello`, and again in `{t:"auth"}` before it expires (Ember's client refreshes 30 s ahead). The auth hook
reads D1 through the module's `env` (`cloudflare:workers`), since the runtime calls it in the Worker and in each
Shard without one.

- **Admission.** The Ember auth hook verifies the token's signature and expiry **and** checks D1 that the session
  is still there (its row: a sign-out, reset or takeover deletes it; `session_end` is only the queue of shard work
  after that, RFC 0002 "Auth") and that the member still backs the actor, with D1's role, as today's upgrade does (RFC 0004 "Session revocation"). A revoked session never opens a socket,
  with or without an unexpired token.
- **An admitted socket.** Every refresh runs the same hook, so a socket keeps access only while its session does.
  Ember already stops a socket's patches and refuses its frames once its token expires, until a fresh one arrives
  (`authExpired`); so the worst case after a revocation is the token's 5 minutes, and only when the close below fails.
- **Session end.** Better Auth's session-delete hook, which today asks each of the user's shards to close the
  session's sockets (`WorkspaceDO.endSession`), calls the Ember shard instead: it closes every socket whose identity
  carries that `sid` (gap G8), with the same 3 tries and `session_end` sweep as today. A password reset and a member
  removal close the same way (by user id). An expired session ends an Ember socket at its token's `exp`, which is
  never later than the session's expiry.
- **Old apps on the adapter.** An app version that only speaks Brigade Sync sends no JWT: its upgrade is
  authenticated by the Worker from the session cookie, as today, and the Worker passes the session id and expiry to
  the adapter (`Brigade-Session`, `Brigade-Session-Expires`, RFC 0004). The adapter checks `session_end` and the
  member at the upgrade, gives the socket an identity carrying the same `sid` and an expiry equal to the session's,
  and refuses an upgrade carrying a session it was told ended. Adapter sockets have no token to refresh, so the
  adapter gives each one the same 5-minute bound itself: it checks the socket's session and member in D1 again every
  5 minutes and before every mutation it runs, and closes the socket (`1012`, as RFC 0004 does) when the session
  ended or the member is gone. With G8 in place, the session-end close above reaches adapter sockets at once by the same
  `sid` and user id; the 5 minutes are the bound only when that close fails. An adapter socket still open closes at the session's
  expiry. No socket, adapter or Ember, outlives its session by more than 5 minutes, or at all once G8 is in.
- **Sensitive mutations** (removing a member, changing a role, acknowledging from a notification) also check the
  session in D1 at the moment they run, as today.

Q33 is decided: auth moves to Ember's `Auth` object (RFC 0017).

## Monitoring, crons and the edges

- **Probes** (RFC 0007 "Placement") are one Durable Object per workspace and region with that region's
  `locationHint`. Ember's location hint is per shard kind; probes need one per key (gap G3). Until then `ProbeDO`
  stays a plain Durable Object and reports results to the workspace's owner of record: the Ember shard's mutation
  when D1's `workspace.engine` is `ember`, `WorkspaceDO` as today when it is `brigade`. The same choice, per workspace
  and per call, routes the status page snapshot and the Slack bridge below, so nothing writes to an Ember shard that
  does not own the workspace yet (a probe failure there would page nobody).
- **The watchdog and its Cron Trigger stay outside Ember.** The dead-man switch exists to notice when the paging
  machinery stops (RFC 0007 "Watching the watcher"); running it on the machinery it watches (Ember's System DO and its
  crons) would remove that independence. The API Worker keeps its own `scheduled` handler for the watchdog and the
  D1 sweeps (`sweepSessionEnds`, `pruneRateLimits`) and hands Ember's System its tick.
- **Status page.** `status-edge` and the KV snapshot stay; the workspace shard's "snapshot out of date" flag and its
  push become a mutation that schedules an action.
- **Slack.** The Slack Worker keeps binding the API's `SlackBridge` entrypoint (RFC 0011 "Shape"); the bridge calls the
  shard's Ember functions as the Slack actor.

## Running Ember inside Brigade

Brigade deploys with Wrangler and its own workflows (RFC 0002 "Environments"), not `ember deploy`. Ember's runtime is
a library (`createEmberWorker`, the `Shard` and `System` classes), so the API Worker exports `Shard` and `System` next
to its own Durable Objects, binds them (`SHARD`, `SYSTEM`) and its Queue, and hands requests under `/ember/*` to the
Ember worker's `fetch` (the dashboard's Worker forwards `/api/*` as today). Ember's schema migrations run on each
shard's first wake, as with `ember deploy`. What `ember deploy` would provision (the actions Queue, the catalog) is
added to `wrangler.jsonc` by hand; the catalog and dashboard are optional. Mounting under a prefix and the binding
names are not a documented contract yet (gap G4).

**As built** (src/ember.ts). The runtime is mounted at `/ember` (`basePath`, Ember 0.3.0), and the API exports `Shard`
and `System` (bindings `SHARD`, `SYSTEM`, Durable Object migration `v4`). Brigade hands it only the three paths its
clients use, `/ember/ws`, `/ember/api/query` and `/ember/api/mutation`, and only for a `workspace:<id>` shard whose
workspace D1 has on `ember`; everything else under `/ember` (admin, storage, actions, health) answers 404. The
instance's monitor cap reaches mutations through `setWorkspaceLimits`, set from the module's `env` when the module
loads, in the Worker and in each Shard alike.

## Data migration

**Decision (owner, 2026-11-07): one copy of every workspace, then one switch, then the old engine goes.** Brigade
says it is not for production use yet and no team pages through it, so the migration need not keep every write made
while it runs. That replaces the per-workspace fenced copy and 30-day rollback this section described before, which
were built for a deployment people depend on.

1. **Both engines ship.** The API Worker runs `WorkspaceDO` and Ember side by side; D1's `workspace_engine`
   (migrations/0017) says which one holds each workspace, `brigade` when it has no row. Nothing reaches an Ember shard
   until its workspace says `ember`: the API mints no Ember token for it and `/ember` answers 404 for its shard
   (src/ember.ts).
2. **Copy.** An operator route (`POST /admin/ember/copy/:workspace`, src/ember-admin.ts, behind `MIGRATION_TOKEN`)
   reads every table of the `WorkspaceDO` in id order (`exportPage`) and writes it to the workspace's Ember shard
   through internal mutations in batches (`migration:put`, ember/migration.ts), idempotent by row id, so the copy can
   run again and overwrite the last one; rows the shard holds and the DO does not are deleted. It checks counts and a hash per table
   on both sides. The switch (`POST /admin/ember/switch/:workspace`) freezes the DO first (step 3) and copies once more from its frozen rows, so no write made after a copy is lost.
   The copy arms nothing: the switch arms the shard's upkeep ticks (`migration:arm`: every tick once, each finding
   what is due) after D1 says `ember`, since rows written by the copy are not a mutation that arms them
   (ember/ticks.ts), and so no tick runs on Ember before it owns the workspace.
3. **Switch.** D1's `workspace_engine` turns to `ember` for every copied workspace, and each `WorkspaceDO` is told
   (`moveToEmber`): it then runs nothing of its own (its alarm only drains the outbox written before), closes its
   sockets so the apps reconnect through the Brigade Sync adapter ("Clients"), refuses every call while the switch copies it once more, and once D1 says `ember` (`forwardToEmber`) forwards what can still reach it (a
   page, an ack, an alert, a probe, Slack and webhook calls routed by an engine cached or last known while D1 was
   out) to the Ember shard, and refuses the rest (`WHEN_MOVED`, src/workspace.ts; src/workspace-moved.ts).
4. **Back.** Until the old engine is deleted, writing `brigade` again (and `moveBack`) turns a workspace back to its `WorkspaceDO`,
   with its rows as they were at the copy; what was written on Ember since is lost. Accepted for the same reason.
5. **Delete.** Once every environment has run on Ember for some days, a PR removes `WorkspaceDO`'s engine, the Queue
   consumer's page path and the old sync code, and a later migration drops their storage.

`dev` goes first, then `staging`, then production. Run on 2026-11-08: `dev` (3 workspaces) and production (1 workspace) switched, every copy checked with no mismatch and no table near the read cap; there is no `staging` Worker on the account. `NEW_WORKSPACE_ENGINE` is `ember` on both. Step 5 (deleting `WorkspaceDO`) waits some days on Ember. The owner approved running the copy against staging and
production data for this migration.

### Parity: what `WorkspaceDO` does, on Ember

No workspace is switched until every row below is on Ember. The API reaches a workspace's shard through
`src/ember-workspace.ts`, which picks the engine from D1 for each call; each area moves there with its Ember functions
(`apps/api/ember/`) and tests on both engines.

| Area                         | `WorkspaceDO` calls                                                                                                            | On Ember                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client mutations and queries | sync frames, `restRead`, `restWrite`, `apiTokenRun`, `apiTokenUsed`                                                            | `workspace:mutate`, `workspace:query` (#184); REST and API tokens: `rest:read`, `rest:write`, `rest:tokenRun`, `rest:tokenUsed` (ember/rest.ts) run src/rest.ts over the shard facade, the request keys in Ember's private SQL tables; the routes reach them through src/ember-rest.ts (`keySeed` and `requestDigest` computed in the Worker, a revoked token's sockets closed with `revokeSockets`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Sessions                     | `endSession`, `signOutUser`, `catchUpSessionEnds`                                                                              | `sessions:*` (this step), sockets closed with `revokeSockets`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Events delivery              | the outbox drain (`OutboxDrain`, from the alarm)                                                                               | `events:*` (ember/events.ts): every mutation with events schedules one drain job (a lease mark keeps it to one), which sends `seq`-ordered batches to `brigade-events` and deletes them after the send; the queue consumer's calls back into the shard (`plan*`, `record*`) move with their areas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Members                      | `changeMember`, `finishLeave`, the repair alarm                                                                                | `members:*` and src/ember-members.ts: D1's conditional writes stand in for the member lock, a failed shard step schedules `members:repair` (reads D1, reconciles); sockets close by user and by API token creator (`by` claim); before a page, a member list older than `MEMBER_STALE_MS` is reconciled first (`members:reconciledAt`, src/ember-paging.ts `freshMembers`). Still to do: the reconcile after activity (`periodic`), `reconcileMembers` on a sync upgrade (with the adapter)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Provisioning and invitations | `provision`, `invite`, `resendInvitation`, `revokeInvitation`, `acceptInvitation`, `declineInvitation`, invitation email plans | `invitations:*` (ember/invitations.ts): the shard's side of `Invitations` (`InvitationLedger`, src/invitation-ledger.ts: the email ledger, the server-only mutation, what a failed one owes) over the shard facade, repaired by the `invitations:repair` action; the orchestration with D1 is the DO's own `Invitations`, run in the Worker without the member lock (src/ember-invitations.ts: D1's conditional writes are the guard). `provision`: a new workspace goes to Ember once `NEW_WORKSPACE_ENGINE` is `ember` (set at the switch), with `workspace_engine` written for it. Area done.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Devices                      | `registerDevice`                                                                                                               | `devices:register` (ember/devices.ts) and src/ember-devices.ts: the Worker catches up D1's `session_end` first, checks a member tombstone against D1, and looks up the session another member registered the phone with before the shard frees it (`free`); `device.touch` runs after a registration that went through or changed nothing, over HTTP and over a socket (`workspace:mutate`, with the token's `sid`). Done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Paging and escalation        | `planPage`, `recordPage`, `receipt`, `acknowledge`, reminders, rotation emails, email plans, escalation timers                 | `paging:plan`, `paging:record`, `paging:deadLettered`, `paging:acknowledge`, `paging:tick` and `paging:remind` (ember/paging.ts), `mailer:*` (ember/mailer.ts): `WorkspaceDO`'s own `Pager`, `Escalations` and `Mailer` over the mutation (ember/shard-facade.ts), their ledgers in Ember's private SQL tables (G9). Two scheduler jobs do the synchronous part of the DO's alarm, each in its own transaction: `paging:tick` (escalation levels, replays, held pushes), armed by the pager and by any mutation that writes `escalation_timers`, and `paging:remind` (follow-up reminders), armed by any mutation that writes `follow_ups` or `member_settings`, so no page transaction reads the follow-ups (ember/ticks.ts). A tick the scheduler gave up on (it failed `maxAttempts` times) is scheduled again by `ticks:sweep`, which the Worker's Cron Trigger runs on up to 1,000 workspaces every 5 minutes (see below) (src/ember-ticks.ts). The consumer and the ack route reach it through src/ember-paging.ts and `workspace_engine` (with D1 out, the engine last known, or `WorkspaceDO`, which once moved forwards page calls to the shard: src/workspace-moved.ts). Receipts: the Worker mints and checks the tokens under a per-workspace key derived from `BETTER_AUTH_SECRET` (key id `k2`, src/ember-receipts.ts), the shard records them (`paging:receipt`); a token the DO minted before the switch is refused. A page the Queue is late with: every page a mutation writes is watched (`page_pending`) and `local:send` (ember/local.ts, an action) sends it through the relay after `PAGE_QUEUE_GRACE_MS`, without the member check against D1 (the shard cannot call itself; the check fails open anyway). Area done. |
| Alerts and monitors          | `report`, `heartbeat`, `alert`, `alertTooLarge`, the alert engine's reroute (needed by a takeover's routes too)                | Alert sources: `alerts:*` (ember/alerts.ts) and src/ember-alerts.ts. The Worker checks the URL secret, the header and the provider's signature over the source and secrets the shard holds, spends `ALERT_LIMIT`, and reads the payload; the shard ingests it with the DO's `AlertIntake` (`ingestPayload`). Quiet alerts are routed again by `alerts:reroute`, armed by a route change and again while any is left, its failed rows kept in `alert_reroute_failed`. Monitors: `monitors:*` (ember/monitors.ts) and src/ember-monitors.ts, with the DO's `Monitoring` over the shard facade. A probe's `report` and a `heartbeat` are mutations, routed by `pageEngine` from `ProbeDO` and the heartbeat route. The alarm's monitor work is the `monitors` tick, an action: `check` (missed heartbeats, stale monitors, the pushes due), the pushes to each region's `ProbeDO`, `pushed`, then `arm`. A member's monitor change arms it at once, and a monitor's own verdict never does. Done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Status page                  | `configureStatusPage`, subscriptions, domain, status emails, the snapshot push                                                 | Settings, snapshot and maintenance: `status:*` (ember/status.ts) and src/ember-status.ts. D1's slug claim and release run in the Worker around `status:current` and `status:configure`. A mutation that puts the snapshot out of date (`touchesStatusPage`, in `run()`) marks it dirty in `shard_meta` and arms the `status` tick: `plan` (`StatusPublisher.planPush`), then KV and D1 in the action, then `record` (`recordPush`). One push at a time, as on the DO: a lease (`status_pushing`) keeps a second from starting until the first is recorded or `STATUS_PUSH_ABANDON_MS` passes. Its expiry lets a replacement start, but it does not cancel the abandoned push's KV or D1 call; that push's late `record` marks the page to go again (`status_repush`). Maintenance windows move on with the `maintenance` tick. Subscriptions (`status:subscription`, `status:expire`), follow names and status emails (`status:planEmail`, `status:recordEmail`, the DO's `StatusMailer` over the facade, its ledger in private SQL tables) run on the shard, sent there by `workspaceStatus` (engine lookup bounded). The page's own domain: `status:changeDomain`, `status:releaseDomain` and `status:domainState`, sent there by `workspaceDomain`. The DO's alarm check is the `domain` tick (`domainDue`, the workspace's `STATUS_DOMAIN_LIMIT` and Cloudflare or the edge in the action, `domainSettle`), with `DomainChecker` split into `due`, `probeDomain` and `settle`. Done                                                                                                                                                                                                                                                       |
| Slack and webhooks           | `slack*`, `planSlack`, `recordSlack`, webhook plans                                                                            | `integrations:*` (ember/integrations.ts) and src/ember-integrations.ts: the DO's `SlackDesk` and `WebhookDesk` over the shard facade, their ledgers in private SQL tables; an install state's nonce and SHA-256 made in the Worker (`keepState`, `takeStateHash`). The alarm's redrive and channel archive are the `webhooks` and `slack` ticks, armed when a desk asks to be woken. Every caller (the notifiers, the webhook routes, `SlackBridge`) reaches them through `workspaceIntegrations` (engine lookup bounded). Done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Export and postmortems       | `buildExport`, `recordExport`, postmortem drafts and revisions                                                                 | `exports:*` (ember/exports.ts) and `postmortems:*` (ember/postmortems.ts), reached through `workspaceExports` / `workspacePostmortems` (src/ember-exports.ts). An export reads its file in several transactions, since each Ember transaction reads a bounded number of rows: `start` checks access, runs `export.reserve` and returns the first member page. The Worker reads the remaining `members` and each incident’s `entries` in pages, assembles the file up to `MAX_EXPORT_BYTES` and calls `record`. Postmortem drafts and revisions run the DO's checks and mutations; the draft's source comes from src/postmortem-source.ts. Done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Clients                      | Brigade Sync sockets                                                                                                           | Admission: `clients:admit` (ember/clients.ts) and src/ember-clients.ts, run on every Ember token the Worker issues. It does what `WorkspaceDO.fetch` does on an upgrade: an API token the shard no longer backs is refused, a tombstone is checked against D1 (with the member fence), phones from before a password reset come off, `member.sync`, a reconcile when the member list is stale (`MEMBER_STALE_MS`), and the ended sessions caught up beside it. The Brigade Sync adapter (src/sync-adapter.ts): `/sync` of a workspace on Ember is held by the Worker, which opens one Ember socket to the shard as the same actor and translates frames (`subscribe`/`mutate` to `sub`/`mut` of `workspace:query`/`workspace:mutate`, Ember's results to `snapshot`, per-subscription `patch` diffs and `mutationResult`); its token is minted again before it expires, after D1's checks, and the socket closes when they fail or the session ends                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

D1 migration 0020 checkpoints each completed group of 20 tick sweep attempts and fixes the last ID for the cycle.
Interrupted groups can repeat. Failed shards and new IDs behind the cursor are visited next cycle.
Owners and admins can read the age of the last attempt (including failures) as `tickSweepAgeMs` on
`/health/workspace`. An unknown age is null.

## Real-device check

What proves Ember's push on real hardware, with what the steps above built:

1. **Relay on Ember (step 1), no new secrets.** Deploy `dev` (the Deploy workflow run by hand with `environment: dev`
   on the branch, which deploys `brigade-relay-dev` and the Workers that bind it). Install a development build of the app pointed at the `dev`
   instance on an iPhone (`expo run:ios --device`, sandbox token) and on an Android phone with
   `google-services.json`. Sign in, allow notifications (and Critical Alerts on a store build), declare a SEV1 from
   the dashboard as another member. Expected: the page on the locked iPhone with the incident's title (the NSE opened
   it), the Android page on the "Pages" channel with the app swiped away, a `delivered` row for each phone in the
   incident's "Who was paged". The relay's logs (`APNs response`, `FCM response`) show the provider's answer; many
   pages in a row must never show `TooManyProviderTokenUpdates`.
2. **Topic and environment rules.** A production-signed build's token registered against the sandbox environment is
   refused (`BadDeviceToken`) and the device dropped; a token for another topic is `DeviceTokenNotForTopic`, the
   device dropped too (RFC 0006 `TOKEN_GONE`).
3. **Direct (step 2).** With the four secrets set on `brigade-api-dev`, the same page goes out without the relay
   (the API's log says `direct`), and with `APNS_KEY_ID` set wrong it still arrives (the relay fallback).

**Result, step 1 (2026-11-06).** `dev` running this step, release builds of the app pointed at it, a workspace with
one declaring member and three paged ones:

- **iPhone 15 Pro Max (iOS 27.2), locked:** a SEV1 rang through CallKit and its alert showed the incident's title (the
  extension opened the envelope); answering acknowledged the incident. A SEV2 with the app closed arrived as an alert
  only, and opened the incident when tapped.
- **iOS Simulator:** the same alert, opened by the extension, `Delivered` in "Who was paged". With no CallKit there,
  the call ends as `failed` and the app posts the page again (RFC 0010, Q14), as designed.
- **Android emulator (Google APIs image, FCM):** a SEV1 rang (Answer / Decline) and its alert arrived opened in the
  background, with the app swiped away (no process, not force-stopped) and in the foreground.
- **The relay's logs:** every `APNs response` signed by Ember (`signer: ember`) and answered 200, sandbox; every `FCM
  response` 200 with Ember's access token; 12 pages in a minute (26 pushes) reused the token, with no
  `TooManyProviderTokenUpdates`, `ExpiredProviderToken` or fallback to the relay's own signers.
- **Not checked:** a Critical Alert (Xcode's development profile cannot carry the entitlement; it needs an ad hoc or
  store build), item 2's refusals, and `Unregistered` after an uninstall, which APNs reports only some time later.

**Result, step 2 (2026-11-06).** `dev` running step 2, with the four APNs secrets and the Firebase service account on
the API Worker:

- **Direct:** a SEV1 rang the iPhone and the Android emulator and both showed `Delivered · Call sent`, with no
  `/send` reaching the relay in that time (only the watchdog's deep health checks).
- **Fallback:** with `APNS_KEY_ID` set wrong on the API, a SEV2 reached the iPhone through the relay's `/send`
  (`APNs response` 200 there) and was acknowledged from the notification; Android, which does not use the APNs key,
  still went direct. The right key id was put back afterwards.

## Ember gaps

What Brigade needs that Ember does not have, each worked around here and proposed for Ember, clean-room:

**Status (2026-11-08).** Ember shipped G1–G8 in 0.3.0 (and app-private SQL tables, G9, in 0.4.0). Brigade uses:

- **G4**: the runtime is mounted with `basePath` (src/ember.ts); nothing rewrites the path.
- **G7**: the relay is on `@freecorps/ember-push` (0.5.0 when this was written) and forces an exchange with the token FCM refused, so
  concurrent sends exchange once. It keeps `retries: 0` and its own deadline, which tell a token endpoint out of reach
  from a refused key for its fallback.
- **G8**: session end, password resets, member changes and revoked API tokens call `revokeSockets` (src/ember-workspace.ts,
  src/ember-members.ts, src/ember-rest.ts). Adapter sockets ride an Ember socket, so they close with it at once.
- **G2**: the shard's action jobs run under Ember's lease. Brigade keeps `page_pending` too: it also covers pages
  through Brigade's own `brigade-events` Queue, and its lease is part of the paging rules.

**Ember 0.5.0 (2026-11-09): no rollback of the API past it.** 0.5.0 converts every shard table to compact storage on
the shard's first boot (the rowid is the creation time; the `_id` and creation-time SQLite indexes are gone; rows
from before keep their ids through a partial index). An API Worker built on Ember 0.4 cannot run on a converted
shard: its creation-order queries name an index that no longer exists, so they fail, and a document it inserts is
not findable by id once 0.5 is back. So after this deploy, fix forward. If the code must go back anyway, the shards
go back with it (Durable Object point-in-time restore to before the deploy), and every write since is lost.
Converted: `dev` 2026-11-09 (3 workspaces, reads of old ids and writes checked), production on the merge of #225.

**Ember 0.5.5 (2026-11-09).** Patch releases since 0.5.0: the migration planner accepts a widened field (an optional
field added to a shape, a larger union) with no data migration (0.5.4, freecorps/ember#45), and Ember's `Auth` gets
what RFC 0017 needs (`defineAuth` from `env`, the server-side `Auth.api` call, `Auth.importUsers`; 0.5.5). Nothing
in them changes how a shard stores its rows, so 0.5.0's "fix forward" note above is unchanged.

**Ember 0.8.0 (2026-11-17): no rollback of the API past it either, for a different reason.** This entry is from
reading Ember's source and running this repository's checks. The upgrade has not run in `dev` or production, on a
device, or over a shard written by 0.5.5: the tests here boot empty shards.

- **What a shard does on its first boot under 0.8.0.** The storage format is the one 0.5.0 introduced (unchanged in
  0.6, 0.7 and 0.8), so there is no table conversion this time. Ember's own runtime tables go from version 4 to 5:
  `_jobs` gains `scheduled_at`, and ended jobs are kept instead of deleted, which is what `ctx.scheduler.get` and
  `list` read. The shard records a `deploy:<version>` bookmark before it upgrades those tables.
- **Going back.** The check that makes a runtime refuse runtime tables newer than its own is new in 0.8.0. An API
  Worker built on Ember 0.5 to 0.7 does not have it, and would run on the upgraded tables without saying so. So after
  this deploy, fix forward. If the code must go back anyway, each shard goes back with it, to the `deploy:<version>`
  bookmark of this deploy (Durable Object point-in-time restore), and every write since is lost. Not determined:
  whether Ember's `Auth` object changes its own tables on this boot (0.8.0 adds a journal table to it for
  cross-shard replication, which Brigade does not use).
- **From 0.8.0 on, that direction is guarded.** A newer runtime rolled back to 0.8.0 is refused by the shard
  (`RuntimeSchemaTooNew` or `StorageFormatTooNew`, read-only meanwhile) instead of run silently, and
  `ember restore --to deploy:<version> --discard-newer` brings such a shard back from the older runtime at the cost
  of what was written since. A shard whose app-schema migration was refused now runs nothing: no queued action job,
  no action with a token.
- **What the code needed.** Types only. `v.any()` now infers `unknown`, so the internal functions that take
  Brigade's own values use `v.unsafeAny()` (the same validator, typed `any` as before). Ember's client takes function
  references rather than names, so `EmberSyncClient` builds the two it dispatches through with `unsafeRef`. No
  function, schema or behaviour changed.
- **Paging.** The relay uses only the token layer of `@freecorps/ember-push` (`apnsProviderToken`,
  `fcmAccessToken`). Between 0.5.5 and 0.8.0 the only file of that package that changed is `component.ts`, which the
  relay does not import.
- **The CLI and the mount.** Ember's admin commands used to drop the path of `--url`, so they could not reach a
  runtime mounted with `basePath`. 0.8.0 keeps it: `--url https://<api host>/ember` works for `restore`,
  `deploy --preflight` and the others.

**Ember 0.10.0 (2026-12-03), with Better Auth 1.7.29.** Like the 0.8.0 entry, this one comes from reading Ember's
source between the two tags and running this repository's checks. It has not run in `dev` or production, on a device,
or over a shard written by 0.8.0.

- **What a shard does on its first boot under 0.10.0.** No table conversion, and the runtime tables stay at version 5.
  Tables that already exist keep compact format 2. A table _created_ from now on uses compact format 3 by default (no
  stored creation-time key), and the first one makes the shard's storage marker `3`, which a runtime before 0.10
  refuses with `StorageFormatTooNew`. This upgrade adds no table. Ember's `Auth` object adds an index on
  `user(createdAt)` and rebuilds `_ember_outbox` once without the `UNIQUE` on its key. Brigade passes `onUserChange`,
  so the user journal triggers stay.
- **Going back to 0.8.** While no format-3 table exists, a Worker built on 0.8 still opens these shards: same runtime
  table version, same storage marker, and Ember keeps the outbox index 0.8 names for one release for this reason.
  Nothing here tested that path, so the rule stays: fix forward, and if the code must go back, each shard goes back to
  the `deploy:<version>` bookmark of this deploy.
- **Phones on older app builds.** The wire protocol is still version 1. What 0.10 adds (`qbatch`, `zframe`, ephemeral
  channels, the RUM colo) is negotiated in `hello`, so an app built on the 0.8 client keeps working against a 0.10
  shard.
- **Paging: the relay's FCM token.** Ember 0.10 no longer shares a Google token exchange between requests: a request
  that awaited another request's exchange resumed in that request's I/O context in workerd, and hung once that request
  ended. `fcmAccessToken` now shares an exchange only between callers that pass the same `exchanges` map, and a relay
  request asks for one token, so the relay passes none. This narrows G7: a token once exchanged is still shared by
  every send of the isolate, and a token another send already replaced is used as is, but sends that ask while no
  token is cached (a cold isolate, or a 401 still being replaced) now exchange once each. Google's token endpoint
  takes that; a page stuck behind another request's exchange is worse. The relay's three tests of the old sharing say
  so now. The relay's own `GoogleTokenCache` (the fallback) still shares an exchange across requests; moving it to the
  same rule is a follow-up. APNs signing is shared per call too now, but a call that signs while another stored a
  newer token takes that one, so APNs still sees one token update.
- **What the code needed.** The relay's tests above, and `retainMs: 0` on the shard's upkeep jobs (below), with a test that checks each one. The rest of the API, the app and the sync client needed nothing.
- **Upkeep jobs keep no finished row.** Since 0.8 a finished job stays in `_jobs` for 7 days. The shard's upkeep
  jobs run all the time (the ticks of ember/ticks.ts, `events:drain`, `members:repair`, `invitations:repair`), so
  they are declared `retainMs: 0` (new in 0.10): a run that succeeded leaves no row, and a failed one is kept as
  before. Nothing in Brigade reads finished jobs (`ctx.scheduler.get`/`list`); `ember_ticks` holds what the ticks
  need. Ember's sparse indexes and `insert(table, (id) => doc)` do not apply: every Brigade table is `{ id, data }`
  with no optional field, and no document is inserted and then patched.
- **One chain per upkeep tick.** `ember_ticks` holds the time of each tick's current job, the earliest anybody still
  needs. An earlier time replaces the pending job and cancels it (`tickAt`). A job that runs while the row is gone or
  not due yet is not the current one: it does nothing and schedules nothing (`takeTick`), except that within
  a second of the row's time it asks to run again then, in case the clock stepped back. Without that, each
  replaced `monitors` tick kept a chain of its own for good. The row is taken in the tick's own transaction, so a tick
  that throws is still the current one when it is retried, and one whose job is lost is scheduled again by
  `ticks:sweep`, or by the next change that asks for that tick, once it is `TICK_LEASE_MS` overdue.
- **Better Auth 1.7.17 → 1.7.29.** `@freecorps/ember-auth` 0.10 needs `~1.7.28`. The lockfile holds one copy of each
  Better Auth package. None of the "action required" notes in 1.7.18 to 1.7.29 covers an API or option Brigade uses.

**Ember 0.11.0 (2026-12-18).** The API, relay, schema tests, sync client and app use the same release. Better Auth
stays at 1.7.29. These notes cover the published packages and local tests. They do not establish rollback safety
on an existing deployment.

- **Workspace access.** Ember now answers a session check that threw with `503 auth_unavailable` and a one-second
  `Retry-After`. Brigade gives the same retry interval and `Cache-Control: no-store` when D1 cannot tell the Worker
  which engine serves a workspace, or when session lookup or admission fails during token issuance. These checks
  precede dispatch. A client must still treat a lost HTTP mutation response after dispatch as an unknown outcome.
- **Reconnects.** A shard can mark a token refusal as a revocation. The sync client passes Ember's `fresh` request
  to the token provider so the phone discards any primed token and asks with the current session cookie. The
  dashboard already requests a token every time. Ember backs off across repeated 1013 closes and resends pending
  mutations with their original ids. The sync tests exercise both paths with Ember's fake server.
- **Sign-in.** Ember checks the IP limit before password hashing. Brigade keeps its sign-in rule for shared
  addresses and its separate per-account check in D1. The Auth object test checks that four sign-ins from one IP
  count four times and a session read adds no count.
- **Deployment.** The wire protocol stays at version 1 and the runtime schema at 5. The embedded Worker keeps its
  existing catalog and single Auth object. Setting `ember.shards` above one on an existing single-object store
  would prevent Auth from starting. Worker-side JWT refresh remains off because workspace admission checks live
  sessions and membership and issues Brigade's own token (RFC 0017). The push transport is unchanged between tags.

**Ember 0.12.0 (2026-12-27).** All Ember packages use the same release. These notes cover the published packages and
local tests, not a rollback on an existing deployment.

- **Kept changes and their author.** Ember now stores a change with the user it was made as, sends it only as that
  user, and after a restart drops one made before any user was known. Both of Brigade's queues belong to one member,
  so a change made before the first token is that member's: the dashboard's queue says so (`getLastUser`), and the
  app's queue does not keep Ember's "made before a user was known" mark. Ember also stores a change a second time
  once its user is known, so the app's `put` replaces the first record in its place.
- **Answers over 4 MiB fail.** The limit also covers the answers of internal mutations. An export reads its timeline
  256 entries at a time, not 512, so a page of the longest updates fits.
- **What does not apply.** Brigade reads no answer of a function as `undefined`, declares no `returns` validator,
  stores no files and mints no token through `ctx.tokens`, so it needs neither `EMBER_STORAGE_SECRET` nor
  `EMBER_TOKEN_SECRET`.
- **Deployment.** The wire protocol stays at version 1, so an app on the 0.11.2 client works with this server.
  `@freecorps/ember-react-native` has no native code.

**Ember 0.12.2 (2026-12-28).** All Ember packages use the same release. Nothing in Brigade changes with it. Its fix to
the next token after a user's own change is for `ember.refresh: { mode: "worker" }`, which Brigade does not use: its
clients get their tokens from `POST /ember-token/:workspace`. The attachment fix of 0.12.1 is in
`@freecorps/ember-email`, which Brigade does not use either. Tables, wire protocol and native code stay as they were.

**Ember 0.13.5 (2026-12-30).** All Ember packages use the same release. These notes come from the source between the
0.12.3 and 0.13.5 tags, this repository's tests and an exercise with both engines on Node SQLite. They do not cover a
rollback on an existing deployment.

- **Storage: new tables stay in format 3.** 0.13 creates tables in format 4 by default, which holds more documents in a
  shard and which 0.12 refuses (`StorageFormatTooNew`). A workspace created after the deploy would then stop, pages
  included, if the API went back to 0.12.3. So `createEmberWorker` gets `compactFormat: 3` (`apps/api/src/ember.ts`),
  and a test reads the format of a shard the runtime opened. Tables that exist keep their format either way. Take the
  option off in a later release, once going back to 0.12 is no longer wanted: `ember shards upgrade` needs it off too.
- **Paging: the shard's alarm.** Ember runs scheduled jobs, storage upkeep and its own bookkeeping in one alarm. A part
  that fails no longer stops the independent ones after it: it waits from 1 s up to 60 s, and they go on. So a failure
  in storage upkeep cannot hold `paging:tick` or `local:send`. Jobs still wait for two checks before them (a killed job
  on record, replicated tables). Logs name the part (`a part of the alarm failed: …`); `alarm failed` remains for the
  rest.
- **Failures right after a deploy.** Ember now answers 503, not 500, for Cloudflare's own `internal error; reference =
  …`, as it already did for a commit its transaction guard refused. Brigade calls the shards' stubs itself, so its
  routes now follow the same rule for both (`apps/api/src/shard-failure.ts`). As with any 503, the change may have been
  made: writes are sent again with the same idempotency key.
- **Scheduled actions stay at least once.** `action({ atMostOnce: true })` is not for `local:send` or `events:drain`: a
  run that was lost would lose its page or its events. The cost is a possible repeat. The shard skips the devices it
  recorded as reached, but the relay forwards what it is given, so a send whose answer or record was lost may go again,
  and its collapse id then replaces the first notification where the platform allows it.
- **What does not apply.** `admitShard`: `serveEmber` already asks D1 for the workspace's engine before any shard is
  reached. `.shard()`, `.within()` and `.retain()`: Brigade's tables declare none. `setAuth`: never called, since each
  client belongs to one member and workspace.
- **Deployment.** The runtime schema stays at 5 and the wire protocol at 1. There are no new bindings, secrets or
  Durable Object classes, and `@freecorps/ember-react-native` has no native code.

**Ember 0.14.0 (2027-01-01).** The [upgrade guide](https://github.com/freecorps/ember/blob/v0.14.0/docs/upgrade-0.14.md)
applies to the embedded runtime and clients. The D1 account import now refuses conflicting ids (RFC 0017 step 4).
Brigade generates text ids and reads `accountId` from a D1 text column.

- **Clients.** Shard tokens already expire by the end of the session or API token that authorized them. No live query
  returns an Ember signed file URL. The sync client closes idle clients and uses neither `setAuth` nor the React
  Native auth listeners. No client interprets a missing Ember function as an HTTP 404.
- **Deployment.** Wrangler leaves `EMBER_VERSION` unbound in every environment. The runtime schema stays at 5,
  the wire protocol at 1 and new tables in format 3. No manual migration, replica resync or audit scrub is needed.
  To roll back, redeploy 0.13.5. Keep auth secrets unchanged and avoid running the import on the old version.

Kept as they are, on purpose:

- **G1, G6**: Brigade's payload, envelope and delivery rules (critical sounds, CallKit, the handle fallback, a token of
  another Firebase project never dropped) are its own and are proven on devices. They stay on the token layer. Moving
  them to `sendToDevices` with `payload`/`seal` changes the paging path for no new behaviour.
- **G3**: `ProbeDO` stays a plain Durable Object, with no change planned. Moving probes onto Ember gains nothing a
  probe needs.
- **G5**: the dashboard's `EmberSyncClient` runs Brigade's own `apply` as one optimistic update for every mutation
  (step 4, "Clients"), rather than Ember's `localOptimisticUpdates`, which is for mutations defined in Ember.

The list below is each gap as it was asked for (2026-11-06), kept as the record. Its "Workaround" lines describe
Brigade before Ember shipped the gap, and hold now only where the status above keeps them (G1, G3, G6, and G2's
`page_pending`).

- **G1 — App-owned payloads in the direct transport.** `sendApns`/`sendFcm`/`sendToDevices` always build the payload
  and the envelope. Proposed: `AddressedPushMessage.payload?: { apns?: Record<string, unknown>; fcmData?:
  Record<string, string> }` sent as given (Ember still sets headers, priority, expiration, collapse id, the provider
  token, retries and error mapping), plus a `PushTransports.seal?(device, message) → { apns, fcmData }` hook so an app
  with its own envelope can use `sendToDevices` and the component; and `sound` taking APNs' critical-sound object with
  `interruptionLevel: "critical"`. Workaround: Brigade builds its payload and uses only the token layer.
- **G2 — Action jobs that must not depend on the Queue.** A dispatched action job's row is deleted once the Queue took
  it. Proposed: per function `action({ dispatch: "shard" })` (run in the shard's alarm, as without a Queue) or a
  lease (`_jobs` keeps the row as `dispatched` until the action reports back, and runs it locally past a grace time).
  Workaround: Brigade's `page_pending` lease and a delayed check job.
- **G3 — A location hint per shard key.** `defineShard({ locationHint })` is per kind. Proposed: `locationHint: (key)
  => string | undefined`. Workaround: `ProbeDO` stays a plain Durable Object.
- **G4 — Embedding the runtime in an existing Worker.** Proposed: document `createEmberWorker` as an embeddable entry
  (binding names, `EMBER_PROJECT`/`EMBER_ENV`, the queues it expects) and a `basePath` option, so an app deployed with
  Wrangler mounts it under `/ember`. Workaround: Brigade rewrites the path before calling it.
- **G5 — Mutations run on the client.** Ember's optimistic updates are hand-written per query; Brigade runs the same
  mutation code on both sides (RFC 0004). Proposed: the "run mutations on the client" item already in Ember's plan
  (§10, "Fica para depois"), with a seeded `ctx.random`. Workaround: one optimistic update per mutation running
  Brigade's `apply` over cached rows.
- **G6 — Error detail from the transport.** `fcmErrorCode` and `apnsErrorCode` map to Ember's codes but Brigade needs the
  provider's raw reason (`DeviceTokenNotForTopic`, FCM's `INVALID_ARGUMENT` about the token, `tokenInvalid`) for its
  delivery rows and its rule that a token of another Firebase project is never dropped. Proposed: keep `reason`
  (the provider's string) on error tickets next to `error`. Workaround: Brigade keeps its own error parsing.
- **G7 — Timeouts on the token layer.** `fcmAccessToken` retries the exchange with backoff and has no deadline; a
  caller with a budget wraps it and the exchange runs on. Proposed: `signal` or `timeoutMs` in `FcmOptions` and
  `ApnsOptions`. Workaround: `retries: 0` and Brigade's own deadline around the call.
  `fcmAccessToken(options, force)` takes no token, unlike `apnsProviderToken`'s `force`, so a send FCM answered 401
  forces an exchange even when another send already replaced the token. Proposed: `force` may be the refused token.
  Workaround: the relay remembers the refused token and forces only while the cache still holds it.
- **G8 — Closing an identity's sockets from the server.** Ember ends a socket's access when its token expires, but
  nothing outside the socket can close it sooner. Proposed: an internal call on the shard that closes (or marks
  `authExpired`) every socket whose identity matches a claim (`sid`, `sub`), used by an app's session-end hook.
  Workaround: the 5-minute token and the D1 check on every refresh ("Auth").

## Configuration history experiment (2026-12-24)

Keep the domain event as the source of intent. Defer a general audit trigger on the workspace tables.
Their `data` is a serialized row. A generic before/after copy would retain fields that the event
deliberately omits. The outbox drains and deletes delivered rows, so an administrator who needs a
durable comparison would need a separate, access-controlled projection.

| Edit              | Current event (RFC 0005)                                                           | Candidate fields for an admin comparison                                        |
| ----------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Escalation policy | `escalation_policy.updated` gives the reason, level count, repeat and default flag | Compare count, repeat and default. Omit recipients.                             |
| Schedule          | `schedule.updated` gives the reason, zone and layer count                          | Compare zone and count. Omit member lists.                                      |
| Alert routing     | `alert_route.moved` names the route and destination position                       | Compare previous and next position. Omit filters, headers, secrets and targets. |

Run `vp test run --config vite.ember.config.ts ember/test/config-history.test.ts` in apps/api.
The isolated Ember 0.11 SQLite fixture models a single typed route change. The trigger reads the
authenticated subject and writes only the route id, actor, time, field and two numbers. The test checks
the exact stored shape after a private field also changes, rejects a viewer, responder, anonymous caller
and another workspace's owner, and checks independent shards. Throwing from the history insert rolls
back the route and the already staged event. The fixture uses synthetic user claims. A production
projection would need the effective actor from `actorOf` and the named server mutation for system
edits, where the RPC has no end-user identity.

The measured write count per fixture edit is one route update and one event insert plus one history
insert in the same transaction. Renumbering several routes would multiply the trigger cost by changed
row count. The fixture discards history when its in-memory shard closes. For a pilot, cap retention at
30 days per workspace, index by time, prune in bounded batches and measure write latency and storage
before committing to a retention policy. Keep history off the client sync surface. A production query
would have to recheck current membership and restrict access to owners and admins.

## Order of work

1. **Relay on Ember's transport** (built). Proves Ember's provider-token and access-token layer with the
   real credentials on `dev`.
2. **Direct sends from the API** with the relay as fallback (built), off until the API has the credentials.
3. **The workspace shard on Ember behind `workspace.engine`**: tables, the Ember-backed `Store`, mutations and
   queries through `brigadeMutation`/`brigadeQuery`, events and pages as scheduler jobs with the page lease, the
   auth hook. Brigade's existing mutation and paging tests run against both engines.
4. **Dashboard on Ember's client** (built): `@freecorps/brigade-sync/ember`'s `EmberSyncClient` under the same hooks,
   picked per workspace ("Clients").
5. **App on Ember's React Native client** (built) next to Brigade Sync, picked per workspace ("Clients").
6. **Monitoring, status page and Slack** calling the Ember shard of a workspace whose `workspace.engine` is `ember`,
   `WorkspaceDO` otherwise; the watchdog unchanged.
7. **Migration route, one copy of every workspace and the switch** ("Data migration") on `dev`, then staging and
   production (approved by the owner).
8. **Removal** of `WorkspaceDO`'s engine and the Queue consumer's page path, once every workspace of an environment
   has run on Ember for some days. The Brigade Sync protocol (`packages/sync`'s client and the adapter) is
   removed separately, and only once `minApp` is past every app release without the Ember client **and** no supported
   self-hosted instance runs the old engine; until then the app keeps both clients.

Open question: Q33 (when, if ever, auth moves to Ember's `Auth`). Q34 is decided: direct first for raw-token phones,
the relay as their fallback and as the route for handle-registered phones.

### Follow-up indexes

On Ember, store the incident, state, owner, due date and completion time alongside each serialized
follow-up. Three secondary indexes support incident details, open work by owner and due date, and
recent completions by owner. Each update still writes one document, including rollback and copies
from the old engine. SQLite maintains three additional index entries per inserted document. The
existing authorization, predicate and sort apply to the candidates returned by these indexes.

The first missing incident key acts as a durable backfill cursor. Read the original table until there
are no missing keys. The recovery sweep schedules a separate job for 100 rows at a time. If a job
is lost, the next sweep resumes it. The same test for missing keys catches rows written by an older
writer. An Ember Migrations registry would add another runner for a single derived projection. The
existing scheduler and the missing-key check cover resumption here.

With 1,000 synthetic follow-ups (one open), 51 local queries against Ember 0.11.1 on Node SQLite
read 1,003 documents before and three after backfill, including identity checks. Median latency fell
from 2.78 ms to 0.18 ms and p95 from 6.76 ms to 0.26 ms. The first 100-row page reported 200 reads
and 100 writes. These local counters exclude Cloudflare billing for index maintenance.

The same backfill covers the time indexes. Escalation, reminder, export and postmortem draft
requests resume the relevant index in 100-row transactions before reading it. A draft takes
its slot only after the follow-up index is ready. Replays and releases continue
during timer backfill. Escalation reads the first 50 timers plus one to decide whether to run
another batch, ordered by time and incident ID. Reminders read at most 500 open follow-ups
and check up to 50 recipients per run.

The public snapshot reads incidents and alerts resolved within the respective 90-day windows
plus every unresolved row, including outages that started earlier. Read up to 256 rows per
history table per transaction, including maintenance. During backfill, keep using the row ID
index for the entire push. Each continuation checks the push lease and dirty version before
returning data. A changed version discards the partial snapshot and leaves a retry pending.
The action assembles the result in memory before writing KV. If one page of alerts cannot
rule out an ongoing outage, schedule the earlier refresh.

Optimistic writes track the tables touched by the shared mutation, including timeline writes by
helpers. Each query reads one table. Seeding still visits every loaded row. With active list,
detail, timeline and directory open, a rename re-evaluates the list and detail (two incident
candidates), skipping the timeline and 100, 500 or 1,000 unrelated member candidates. Across 51
renames per synthetic directory in Node with the in-process Ember server, synchronous p95 fell
from 0.70/2.05/3.07 ms to 0.57/1.11/1.75 ms. Entry-level handset measurements remain open.

The dashboard saves only unconfirmed `incident.postUpdate` records in sessionStorage, keyed by
tab client, signed-in user, session and workspace. A restored record keeps its mid. Restoration
checks the current role and discards records older than 24 hours. The gate needs a fresh
session and membership before loading after a reload, so a cold start offline waits for
connectivity. A blocked write leaves the online client running and warns against reloading.
Sign-out clears the tab's queues. On token refresh the Worker checks the tab's expected session
against the cookie to prevent replay after another tab signs into a different account. Deploy
the Worker first. Acknowledgements stay in memory and the dashboard waits for the shard's row.

### Mobile offline read trial (#271)

**Adjust before shipping.** Keep the existing pending-write queue separate. Start with a single read-only
summary if device testing and a storage review justify it. The phone currently has no Expo SQLite dependency.
The Node SQLite trial in `offline-summary.test.ts` closed the database, reopened without a network, read a
60-second-old summary and replaced it with an empty result on reconnect. A two-page volume refused a
replacement. The server view remains usable. On an Android 14 emulator, force-stopping Expo Go and
reopening the standalone trial in airplane mode with Wi-Fi off recovered the native SQLite result
at 17.6 seconds old. Reconnecting replaced it with an empty result.

The Node prototype subscribes to the app's `membershipsStore` with synthetic session identifiers.
The kept workspace opens offline. Reloading the list hides the result immediately. An empty list,
`forget()` on logout, picking another workspace or disposing the instance clears it. A query started
before any of these transitions cannot repopulate SQLite even after access returns. The list alone
cannot distinguish a failed request from a refused session. Require a separate session and shard
admission check on reconnect before shipping. Test the complete sign-out flow, protected storage,
backup exclusion and failed deletion on devices first.

- A raw last result is easy to reopen but retains entire incidents and the rotation of other members.
  In a separate local trial with Ember Offline 0.11.1, `expoSqliteStorage` used a Node SQLite shim for
  Expo's synchronous methods. Save a confirmed `workspace:query` for `incidents.active`, flush, close,
  open and load again. With no local query registration, the first identity got one cached row, a second
  identity got no result and version two replaced the row with an empty list. Brigade dispatches multiple
  queries through one opaque function. A replica would need an adapter for its row envelopes and permissions.
  Neither approach automatically supplies a trustworthy wall-clock age for a group of subscriptions.
- Instead, use the oldest confirmation time of the active, schedule and override results. Persist at most
  20 incident numbers and severities in server order, the total and the next personal shift's schedule id and
  times. Show last sync time and age. Discard after 15 minutes, clock reversal, logout, instance, workspace
  or session change, or admission refusal. Offline revocation can only be observed on reconnect. Hide on
  reconnect until admission succeeds, invalidate outstanding saves on removal and replace from fresh results.
  Pending ACKs, pages and cover changes must wait for a server result. Never infer them from the summary.

### Populated upgrade rehearsal and WorkspaceDO retirement (#272, #216)

The SQLite event suite builds the pre-index workspace schema, writes a member and an incident through
the named mutations and closes the database with its drain outstanding. Copy the closed file before
migration. Opening with the current schema retained the incident id, number and both complete events in
sequence. A second declaration after upgrade survived another reopen. Running the drain against the test
Queue delivered three event ids in order and zero on a second run. Opening the untouched backup with
the earlier schema recovered just the first incident and its two pending events. This illustrates both
lost writes and the risk of resending restored events to consumers that have already accepted them.

CI uses the patched engine for both schemas. In a separate disposable run the old and restored files
used the 0.11.0 server's `createEngine` and the migrated file used 0.11.1. Keep the previous engine
isolated from traffic. This exercise covers the SQLite engine and a scheduled handler. The Worker
suites separately cover Brigade Sync hello/subscribe/mutate/patch, switch-back, provider refusal,
local dispatch and late Queue replay. They use simulated providers. For Auth see RFC 0017.

We repeated the file exercise from 0.11.1 to 0.11.2. Both dashboard tests passed with the
0.11.1 client against the new Worker. To check runtime scheduling on a disposable workerd
instance, hold Queue delivery after declaring a synthetic incident. Save the object's SQL tables
and alarm with one pending page and one scheduled `local:send`. Empty and restore the tables,
compare each row count, restore the alarm and abort the object. Reopening on the new runtime
preserved the event and job deadline. After the 60-second grace the fake relay received one
send, the pending row disappeared and replay through the consumer added zero sends. This was
a logical restore. Rehearse Cloudflare bookmark recovery on a deployed disposable object before
retiring the forwarding path.

**Keep WorkspaceDO.** When D1 is unavailable and the Worker has no engine cached, page routing still
uses the moved object's forwarding path. Before deleting it, prove a cold fallback with the same
lease and replay guarantees. Check the engine inventory and sweep lag for each deployment, close the
remaining transaction budget gaps (#210), verify the deployed restore and check current phone
delivery and ACK (#275, #276). Preserve the adapter
for older clients. Retire migration routes and their secrets only after recovery works independently,
then remove storage in a later migration.

Fix forward after storage conversion, a runtime schema bump or a security update. If an incompatible
deployment must be reversed, pause writes and dispatch, capture the current state and agree to the
write-loss window before restoring affected objects to their pre-deploy bookmarks. Reconcile D1,
outstanding pages, event ids and consumer receipts before resuming. A Worker rollback alone cannot
restore data or retract an external delivery.

### Incident viewing trial (#273)

**Defer enabling rooms.** A count of other people viewing could help a handoff, but an attached
socket can outlive a visible screen. Ask responders whether the count would change their next action
and whether they would read it as ownership. Feedback is pending. ACK stays an explicit
`incident.ack` mutation.

In a disposable workerd run on 0.11.1 we added `app: defineApp({ channels })` beside the existing
function map in `createEmberWorker`. One `incident:*` channel checked the verified session, workspace
shard, role's `incident:read` and incident id syntax. Two different users negotiated `ephemeral`
on their workspace sockets and joined the same declared incident. Reading `incident.byId` and
`incident.timeline` again returned identical results. Removing the responder through the membership
route delivered a leave to the owner. The two joins generated three server frames (two snapshots and
one delta), 545 UTF-8 JSON bytes excluding handshake, client frames and transport overhead.

A second harness used Ember Presence's channel helper and the runtime's channel implementation with
synthetic attachments and a controlled clock. It refused the wrong incident under an extra scoped
claim, removed a reauthenticated user without access, and closed a silent socket with 4408 at the
next join after 90,001 ms. Expiry is activity-driven. A background tab answering pings may stay
present indefinitely. Explicitly leave on hide, navigation and logout, suppress stale counts locally,
and deduplicate the other subjects across tabs and devices.

Brigade currently registers functions without channels. A pure join predicate cannot query the shard
for incident existence or a changed row-level grant. A rollout needs admission bound to the authorized
incident if access can vary within a workspace, revocation on access changes, and client support for
join/leave and visibility. The illustrative count hides names, but members still receive subject ids.
Keep the experiment out of production until that disclosure and the user benefit are reviewed.

### Resuming a bounded export (#274)

**Keep the batched Worker for now.** A disposable workerd trial registered Ember Workflows
0.11.1 with `defineApp().use(workflows)` in `createEmberWorker`, alongside the existing
`exports` module. A `WorkflowManager` driver ran only on the test workspace. Three synthetic
incidents fit a single date selection. Both paths used the same incident data throughout the trial.

| Point in the experiment            | Current Worker                                                                           | Workflow                                                                                                                                                                              |
| ---------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After the first one-incident batch | The Worker holds the cursor and UTF-8 parts. Throwing before the second read loses both. | The journal held the opening, ordered IDs and first batch. Status reported a pending test event at step index 2. One reservation, zero listings.                                      |
| Resume                             | Calling `buildExport` again allocated another ID and took a second hourly slot.          | Aborting the shard with `state.abort` and reopening it preserved the journal and counts. Sending the resume event continued at the second incident. Each of the three reads ran once. |
| Publish                            | The route streams to R2, records the file and tries to delete it on failure.             | Two attempts of one action, one R2 object, one `exports:record` step and one listing. The same reservation covered the entire run.                                                    |

The workflow used `exports:start` once and the count of journaled `exports:entries` steps
as the cursor. It counted UTF-8 bytes including the closing delimiter against `MAX_EXPORT_BYTES`.
The publish action wrote the usual workspace/export key with `If-None-Match: *`, then threw to
simulate losing the response. The retry verified the existing bytes before returning the key.
The normal authenticated download returned 200 and 2,146 bytes of valid JSON. Comparing the decoded
file with a fresh Worker build, normalizing only `exportedAt`, preserved every field and array order.

The seven-step run gives durable progress and recovery for a known job ID. A second HTTP submission
would still need a stable request ID mapped to that job. This small trial journaled private entry
bodies and assembled one action input in memory. Replaying the growing journal costs quadratic work
and the full 25 MiB file budget need not fit Ember's argument or journal limits. A separate read
and write step per incident would already exhaust the default 1,000 steps at 500 incidents.

Reconsider this for recurring interrupted exports if we can stage bounded parts with stable keys,
journal only offsets and references, and clean up partial objects and journals on failure and
expiry. Budget scheduler work alongside paging, recheck access on resume and before publication,
and version the driver so deployments can finish older runs. The existing route avoids that extra
state and keeps the hourly charge for each new build (RFC 0013).
