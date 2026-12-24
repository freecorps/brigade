# Mobile OIDC for self-hosted instances

**Recommendation (2026-12-24).** Defer the provider prototype until an operator can name a required
identity provider, describe the access policy blocking deployment and help validate a pilot.
An employer that disables local passwords may need OIDC even if the current login is fast.

## Evidence

I searched public Brigade issues, including closed issues and comments, for `OIDC`, `SSO`,
`"single sign-on"`, `SAML` and `"enterprise login"` separately. The sole match was the
[evaluation request](https://github.com/freecorps/brigade/issues/266) itself.
The [architecture](../rfcs/0002-architecture.md) and [app guide](../../apps/mobile/README.md)
describe a future browser flow. Neither identifies a deployment waiting on it. Private feedback
and operator interviews are outside this sample.

## Compatibility and operating costs

The [API](../../apps/api/src/auth.ts) configures password sign-in and Expo for both Auth engines.
Better Auth's generic OAuth plugin exposes PKCE and sign-up controls. Brigade would still need to
prove that the provider works with [Ember Auth](../rfcs/0017-auth-on-ember.md), including session
revocation and account storage. Keep the first trial on a disposable Ember instance. D1 compatibility
and migrating linked provider identities would need independent verification.

Register an exact HTTPS callback for each instance. Its operator owns the issuer, client registration,
secret rotation and outage recovery. Keep secrets on the server. The
[Worker](../../apps/api/src/index.ts) refuses the Expo authorization proxy. The current address-only
link selects a server. Sending a session back through it would expose credentials to any app
registered for that scheme. Verified app links would require domain association for every
self-hosted origin.

## Conditions for a pilot

1. Use one issuer and the system browser with authorization code flow and PKCE. Bind the request to
   the initiating app, instance and issuer. Validate state, nonce and issuer. Return through HTTPS
   and require proof from the initiating app before issuing its session.
2. On iOS and Android, try success, cancellation, expiry, a repeated callback and switching instances
   mid-flow. Only a successful return to the initiating instance may create a session there. Keep
   other instances signed in. Match accounts by issuer and subject. Require explicit verification
   before linking a local account.
3. Test closed registration and an invitation for a different address. Recheck membership and
   invitation eligibility on the server. Resume the intended invitation after sign-in and verify
   that accepting creates no extra workspace.
4. Simulate provider downtime. Where local access is allowed, test a pre-provisioned owner with a
   separate password and its recovery path. An already signed-in dashboard can approve a phone by
   QR while that session is valid. Where policy mandates SSO, agree on an audited emergency access
   procedure with the operator before launch. Never relax registration during an outage.

Proceed only if the pilot satisfies the operator's policy and demonstrates recovery on both platforms.
No provider or device callback was exercised in this evaluation.
