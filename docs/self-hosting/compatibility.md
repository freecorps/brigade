# Install, pair and qualify a Brigade build

Reviewed against the source tree on 2026-12-24. For a fresh deployment follow [Self-host setup](../../apps/api/README.md#self-host-setup)
and [First owner](../../apps/api/README.md#first-owner). For a private build follow [Run your own app and relay](own-app.md).
Public distribution and hosted relay access still have open release gates below.

## Choose a compatible combination

Check the dashboard's `GET /api/config` for the actual API, minimum app and relay. The current candidate is
**0.2.0** on Expo SDK 58. The instance advertises API **1** and minimum app **0.2.0**.
[Build definition](../../apps/mobile/app.config.ts) · [API constants](../../apps/api/src/relay-instance.ts)

| App                                 | Instance and workspace                           | Paging path                                | Expected result                                                              |
| ----------------------------------- | ------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------- |
| 0.2.0 private build                 | API 1, Ember workspace                           | Matching own relay and registered instance | Pair and verify a test receipt with the private build.                       |
| 0.2.0 private build                 | API 1, Ember workspace, build's default instance | Direct APNs or FCM configured              | Test each provider. Direct-only health can show a missing relay.             |
| 0.2.0 shared build                  | API 1, Ember workspace                           | Matching hosted relay                      | Requires released build, effective terms and registration.                   |
| 0.2.0 added instance                | API 1, Ember workspace                           | No relay                                   | Sign in and follow incidents. Use the dashboard and eligible email fallback. |
| 0.2.0                               | API 1, Ember workspace                           | Different relay origin                     | Install the matching build shown by the dashboard.                           |
| 0.2.0                               | Legacy WorkspaceDO                               | Any                                        | Migrate the workspace before using the Ember-only clients.                   |
| 0.1.x or below the instance minimum | Current instance                                 | Any                                        | Update the app. Older raw-token builds are historical.                       |

The workspace engine and Auth are independent. Use `NEW_WORKSPACE_ENGINE=ember` and check existing
workspaces separately. D1 Auth and Ember Auth both keep the directory in D1. Set the HTTPS dashboard
origin before switching Auth and plan a fresh sign-in. For this revision apply migrations through 0018.
[Workspace migration](../../apps/api/README.md#migrating-to-ember) · [Auth cutover](../rfcs/0017-auth-on-ember.md)

## Pair and test in both languages

Open the dashboard's `/use-the-app` page. Check the host on the phone, then enter the two digits
from the phone on the dashboard. The code expires in two minutes and works once. A wrong number
ends that attempt. With camera access denied, enter the dashboard address and use email and password.

| Step               | English                              | pt-BR                                            |
| ------------------ | ------------------------------------ | ------------------------------------------------ |
| Dashboard          | Use the app                          | Use o app                                        |
| Choose sign-in     | Sign in with a QR code               | Entrar com um QR code                            |
| Phone              | Scan a QR code                       | Ler um QR code                                   |
| Enter the digits   | Number on your phone                 | Número no seu celular                            |
| Approve            | Sign in                              | Entrar                                           |
| No mobile delivery | This instance cannot page this phone | Esta instância não consegue chamar este telefone |

Allow notifications, check the intended workspace and run the isolated drill in the setup guide.
Count delivery only when the device receipt is visible. Record unknown where unsupported.
[Pairing steps and limits](phones.md#how-your-team-gets-the-app) · [English](../../packages/i18n/messages/en.json) · [pt-BR](../../packages/i18n/messages/pt-BR.json)

## Evidence and remaining decisions

- **2026-11-06, historical dev builds.** iPhone 15 Pro Max, iOS simulator and Android emulator exercised relay
  delivery. The iPhone and Android emulator also received direct pages. The iPhone received a fallback page.
  [RFC 0016 device results](../rfcs/0016-ember.md#real-device-check)
- **2026-11-08, historical deployment.** Three dev workspaces and one production workspace switched to
  Ember. The migration report recorded no staging Worker. Confirm the live targets for this candidate.
  [Migration record](../rfcs/0016-ember.md#data-migration)
- **2026-12-24, source and automated checks.** Ember 0.11.1, Better Auth 1.7.29. The local setup tests
  simulate readiness, registration and receipt states. The label table was checked against both catalogs.
  Physical device results for the current candidate remain open. [Runtime notes](../rfcs/0016-ember.md#ember-gaps)

| Gate         | Responsible party              | Evidence or question to close                                                                                                                                                                                  |
| ------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS          | Freecorps mobile release owner | TestFlight submission is configured. Record the approved listing and public build number. [Build notes](../../apps/mobile/README.md)                                                                           |
| Android      | Freecorps mobile release owner | Confirm Play submission access, listing and public version. [Roadmap](../roadmap.md)                                                                                                                           |
| CLA          | Freecorps and counsel          | Confirm reviewed text and CLA Assistant activation. The governance RFC is a draft. [RFC 0009](../rfcs/0009-licensing-and-governance.md)                                                                        |
| Hosted relay | Heitor and counsel             | Domain attached. Record the final published terms URL, version and effective date before offering access. [Q31](../open-questions.md#q31--what-is-left-of-the-hosted-relays-public-address-rfc-0015-section-8) |
| Deployment   | Instance operator              | Record target, migration level, Auth engine, workspace engine and relay choice for dev, staging if provisioned, and production. [API guide](../../apps/api/README.md)                                          |

For each release candidate:

- [ ] Record date, revision, native build, runtime fingerprint, distribution channel, OS and device model.
- [ ] Repeat password and QR pairing in both locales. Check a wrong number, expiry and denied camera access.
- [ ] Confirm registration, receipt and acknowledgement on locked iOS and physical Android. Check the configured fallback, direct path and Critical Alerts on an entitled build.
- [ ] Record each result and evidence link beside its gate. Keep credentials, QR codes and incident contents out of the record.
