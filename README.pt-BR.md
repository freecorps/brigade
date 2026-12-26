# Freecorps Brigade

**Gestão de incidentes open source que roda na sua conta Cloudflare.**
Monitores, alertas, plantão, incidentes, Slack e apps mobile nativos — sem cobrança por usuário.

> 🚧 **Em desenvolvimento.** A Freecorps usa o Brigade em produção, inclusive na [própria status page](https://status.freecorps.com.br).
> Já dá para hospedar o seu, mas a instalação é manual e os apps mobile ainda não estão nas lojas. Veja [o que falta](#o-que-falta).

[English](README.md)

## O que faz

- **Monitores** HTTP, TCP e heartbeat, verificados de várias regiões, com alerta por quórum
- **Alertas** dos seus monitores, do Grafana, do Datadog, do Sentry ou de um webhook genérico, deduplicados e roteados
- **Incidentes** com severidade, status, papéis, campos customizados e timeline ao vivo
- **Plantão** com escalas, trocas e políticas de escalonamento, e o registro de quem foi chamado e por quê
- **Apps mobile** (iOS/Android) com chamados criptografados, que também podem tocar como ligação. No iOS dá para
  confirmar pela notificação
- **Slack** pra declarar e conduzir incidentes onde o time já conversa
- **Status pages** com inscrição por email, manutenção programada, barras de uptime e feeds
- **Follow-ups** e **postmortems**, com rascunho opcional por IA
- **API HTTP**, webhooks assinados e [SDK TypeScript](packages/sdk) (`@freecorps/brigade-sdk`)
- **Sync em tempo real** entre web e mobile
- **Inglês e português** no painel, nos apps e nas status pages

## O que falta

- Os apps de iOS e Android não estão na App Store nem no Google Play. Até lá, você pode
  [compilar seu próprio app e relay](docs/self-hosting/own-app.md) (em inglês).
- O relay de push hospedado pela Freecorps só abre para outras instâncias quando os termos forem finais.
- Não há assistente de instalação. Você cria os recursos e os secrets da Cloudflare à mão.
- Confirmar pela notificação ainda não funciona no Android.

O resto está no [roadmap](docs/roadmap.md) (em inglês).

## Como funciona

O Brigade roda na Cloudflare: Workers, Durable Objects (estado e sync em tempo real), D1, Queues, KV e R2. Os
clientes atuais precisam de workspaces no [Ember](https://github.com/freecorps/ember), nosso backend reativo para
Workers, que o guia de instalação ativa.

## Documentação

Os documentos de design estão em inglês, em [`docs/`](docs/). Comece pela [visão e escopo](docs/rfcs/0001-vision-and-scope.md),
o [roadmap](docs/roadmap.md) e as [questões em aberto](docs/open-questions.md).

Para quem hospeda o Brigade (em inglês): [instalação](apps/api/README.md#self-host-setup), [Page your team with the Brigade app](docs/self-hosting/phones.md), que
pagina os celulares pelo relay da Freecorps e o app das lojas, e [Run your own app and relay](docs/self-hosting/own-app.md).

## Licença

As aplicações são licenciadas sob [AGPL-3.0](LICENSE). Os pacotes em `packages/` são MIT.

"Freecorps" e "Freecorps Brigade" são marcas da Freecorps Tecnologia da Informação LTDA.
