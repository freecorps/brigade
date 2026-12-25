# Shared connector diagnostics

**Adjust before adoption.** The operator can use the same four fields across three connectors.
Keep the projection server-side, scoped to one connection and available only to owners and admins.
The prototype runs in API tests. It takes newest-first observations and returns a connector kind, the
last observed success or null, a category and a suggested action. Absence of history means unknown.

| Synthetic observation                        | Last success           | Category      | Next action                   |
| -------------------------------------------- | ---------------------- | ------------- | ----------------------------- |
| Webhook returns 503 through all attempts     | Unknown                | Unavailable   | Verify recovery before replay |
| Same event delivered after recovery          | Replay attempt time    | Healthy       | None                          |
| Slack refuses authorization after a post     | Previous post time     | Authorization | Reconnect                     |
| Inbound mapping produces an invalid severity | Last valid sample time | Malformed     | Check mapping                 |

Webhook health uses the stored attempt log. Slack uses post results. Inbound success means the sample
passed the ingestion validator. An actual incident may be suppressed by a route. A single green indicator
would hide those distinctions. Slack and inbound samples are synthetic and transient. Production needs
bounded outcome history keyed by connection, cleared on replacement and translated actions (RFC 0008).
Keep URLs, tokens, channel IDs, provider text, snippets, labels and payloads out of the shared response.

## Replay and SDK experiment

The webhook test delivered an incident to one simulated phone while the receiver returned 503.
After retries ran out, an owner requested a manual replay. The recovered receiver observed the original
event ID once, even when the replay job ran twice. One incident remained and the replay sent zero pages.
A receiver that already processed a request before losing the response must deduplicate by webhook ID.

The SDK example declares a real incident when pointed at a live instance. Run in a disposable workspace
with a synthetic receiver. Supply the dashboard API base URL (ending in /api) and a token scoped to
`incident:declare`. Keep the same event ID and body on retries.

```ts
import { createClient } from "@freecorps/brigade-sdk";

const client = createClient({
  baseUrl: process.env.BRIGADE_API_URL!,
  token: process.env.BRIGADE_TOKEN!,
});
const workspaceId = process.env.BRIGADE_WORKSPACE_ID!;
const declare = () =>
  client.declareIncident(
    workspaceId,
    { title: "Synthetic checkout failure", severity: "sev1" },
    { idempotencyKey: "connector:synthetic-42" },
  );
const first = await declare();
const retry = await declare();
if (first.incident.id !== retry.incident.id) throw new Error("Replay changed the incident");
```

The REST test sends both calls through the Worker and validates the request and 201 response against
the published OpenAPI document. Both calls returned one incident ID. Reprocessing the one declaration
event twice produced one simulated relay send. Use the synthetic tests to check configuration without
contacting a live destination.

From `apps/api`, run `vp test test/connector-health.test.ts test/rest.test.ts test/webhooks.test.ts`.
