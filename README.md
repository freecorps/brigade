# Freecorps Brigade

**Open-source incident management that deploys to your Cloudflare account.**
Monitors, alerts, on-call, incidents, Slack and native mobile apps — without per-seat pricing.

> 🚧 **In development.** Freecorps runs Brigade in production, including [its own status page](https://status.freecorps.com.br).
> You can self-host it today, but setup is manual and the mobile apps are not in the stores yet. See [what is missing](#what-is-missing).

[Português (Brasil)](README.pt-BR.md)

## What it does

- **Monitors** over HTTP, TCP and heartbeat, checked from multiple regions with quorum-based alerting
- **Alerts** from your own monitors, Grafana, Datadog, Sentry or a generic webhook, deduplicated and routed
- **Incidents** with severity, status, roles, custom fields and a live timeline
- **On-call** schedules, overrides and escalation policies, with a record of who was paged and why
- **Mobile apps** (iOS/Android) with encrypted pages and pages that ring as a call. On iOS you can acknowledge from the
  notification
- **Slack** to declare and run incidents where your team already talks
- **Status pages** with email subscriptions, scheduled maintenance, uptime bars and feeds
- **Follow-ups** and **postmortems**, with optional AI drafts
- **HTTP API**, signed webhooks and a [TypeScript SDK](packages/sdk) (`@freecorps/brigade-sdk`)
- **Real-time sync** across web and mobile
- **English and Portuguese** in the dashboard, the apps and the status pages

## What is missing

- The iOS and Android apps are not in the App Store or Google Play. Until they are, you can
  [build your own app and relay](docs/self-hosting/own-app.md).
- Freecorps' hosted push relay is not open to self-hosters until its terms are final.
- There is no setup wizard. You create the Cloudflare resources and secrets by hand.
- Acknowledging from the notification does not work on Android yet.

The [roadmap](docs/roadmap.md) tracks the rest.

## How it works

Brigade runs on Cloudflare: Workers, Durable Objects (real-time state and sync), D1, Queues, KV and R2. Current
clients need workspaces on [Ember](https://github.com/freecorps/ember), our reactive backend for Workers, which the setup
guide turns on.
See [RFC 0002, Architecture](docs/rfcs/0002-architecture.md) and [RFC 0016, Brigade on Ember](docs/rfcs/0016-ember.md).

## Docs

- [Vision and scope](docs/rfcs/0001-vision-and-scope.md)
- [Architecture](docs/rfcs/0002-architecture.md)
- [Domain model](docs/rfcs/0003-domain-model.md)
- [Sync engine](docs/rfcs/0004-sync-engine.md)
- [Events and integrations](docs/rfcs/0005-events-and-integrations.md)
- [Push notifications and relay](docs/rfcs/0006-push-relay.md)
- [Monitoring](docs/rfcs/0007-monitoring.md)
- [Internationalization](docs/rfcs/0008-i18n.md)
- [Licensing and governance](docs/rfcs/0009-licensing-and-governance.md)
- [Voice paging](docs/rfcs/0010-voice-paging.md)
- [Roadmap](docs/roadmap.md) · [Open questions](docs/open-questions.md)

Self-hosting:

- [Set up an instance](apps/api/README.md#self-host-setup)
- [Installation, app compatibility and release checklist](docs/self-hosting/compatibility.md)
- [Page your team with the Brigade app](docs/self-hosting/phones.md) (Freecorps' relay, the default)
- [Run your own app and relay](docs/self-hosting/own-app.md)

## Development

Requires [Vite+](https://viteplus.dev) (`vp`). Bun is the package manager (pinned in `package.json`).

```bash
vp install          # install dependencies
vp check            # format, lint, type check
vp run -r test      # run tests in every package
vp run -r build     # build every package
vp run dev          # dashboard + web Worker + API Worker + Durable Object on localhost:5173
```

## License

Applications are licensed under [AGPL-3.0](LICENSE). Packages under `packages/` are MIT.
See [RFC 0009](docs/rfcs/0009-licensing-and-governance.md).

"Freecorps" and "Freecorps Brigade" are trademarks of Freecorps Tecnologia da Informação LTDA.
