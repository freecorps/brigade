# Paging and acknowledgement checks

Use a test workspace with synthetic incidents, a responder and a second responder on the next escalation
level. Keep production phones and integrations out of the test workspace.

## Delivery evidence for the engine cutover (#216)

Run `vp test test/direct-push.test.ts test/notify.test.ts test/ember.test.ts test/ack.test.ts` in
`apps/api`. The Worker tests use simulated providers and a real test shard. Count requests by event and
device, separating alert pushes from calls.

| Scenario                                                    | Observable result                                                                                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| APNs accepts a raw token                                    | One direct alert. The relay receives no alert.                                                                                                                     |
| APNs rejects the instance key and the token relay times out | The signed handle route takes the alert and one SEV1 call. Replaying the settled event makes zero further requests.                                                |
| A handle-only phone and a delayed Queue on Ember            | Inject an overdue lease into the local sender. The shard plans and records one alert and one call with the event's call ID. A late Queue copy sends neither again. |
| A token-only phone and a delayed Queue on Ember             | The same replay after local dispatch leaves the request count at one.                                                                                              |
| Relay unavailable through the retry budget                  | The timeline records a failed page. Previously successful devices stay out of retries.                                                                             |
| The first ACK response is lost                              | Reusing the key returns the original result. A different ACK conflicts. The timeline and outbox each contain one ACK.                                              |

An accepted push can still have an unknown delivery outcome. A timeout may hide provider acceptance.
The replay checks cover completed shard records. Physical ring counts and concurrent in-flight sends
need separate evidence before retiring the compatibility path.

## Physical phone matrix (#276)

Both platforms are pending. Run every row on a physical iPhone and Android phone, first on the open
instance and again with a different instance open. Use a fresh incident for each channel and state.
Repeat with a standard notification, an authorized Critical Alert on an entitled build and a SEV1 call
where supported. Mark unsupported combinations with the reason.

| State                        | Action and expected evidence                                                                                          | iPhone  | Android |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| Foreground                   | Open the notification, check escalation still runs, then acknowledge.                                                 | Pending | Pending |
| Suspended                    | Use the notification action or answer and press 1 twice. Count one ACK.                                               | Pending | Pending |
| Terminated                   | Cold start from the action. Check the correct instance, workspace and incident.                                       | Pending | Pending |
| Locked                       | Authenticate when prompted. Verify the server actor and the next level stops.                                         | Pending | Pending |
| Wi-Fi drops after submission | Lose the response. Restore connectivity, exercise retry or the matching socket and check for a single timeline entry. | Pending | Pending |
| Offline before submission    | Verify recovery is visible and escalation continues until the server accepts an ACK.                                  | Pending | Pending |
| Expired session              | Confirm the refusal, sign in again on the original instance, reopen and acknowledge.                                  | Pending | Pending |

Record the phone model, OS version, app version and build, channel, state, instance position, UTC send
time, receipt or unknown, action time, server confirmation time, timeline ACK count, escalation state and
recovery path. Use synthetic labels only. A missing server confirmation stays unknown until checked on
the dashboard. Repeat any case with a missing page using the configured fallback.

## Workspace delivery health

As a workspace owner or admin, open `/api/health/workspace?workspaceId=<id>` on the dashboard origin.
Use the workspace ID from the dashboard. Refresh after a recovery. HTTP 503 means the sample is unknown.

- `outbox` is `empty`, `pending` or `stalled`. A stalled queue has waited ten minutes with no successful batch since that window began.
- `oldestAgeMs` measures the wait of the oldest queued event. `lastSentAt` is a Unix millisecond timestamp for the last successful batch observed since the upgrade. A null timestamp means no observation yet.
- `overdue` lists Ember jobs delayed past the scheduler lease or the legacy alarm and escalation timer delayed over a minute. Either overdue work or a stalled outbox sets `status` to `degraded`. A fresh sample clears the warning when both recover.

Each authorized read asks one workspace for its oldest event, last send and timers. A five-minute poll
across 1,000 workspaces would make 288,000 shard requests per day, even for idle teams. Use this check
on demand. The independent watchdog continues to report instance-wide status.
