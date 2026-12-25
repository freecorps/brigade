import { expect, test } from "vite-plus/test";
import { inboundHealth, slackHealth, webhookHealth } from "./connector-health.ts";

test("a shared diagnostic view keeps only observed times, categories and actions", () => {
  const marker = "private-fixture";
  const webhook = { url: "https://receiver.example.com/" + marker, enabled: true, recent: [] };
  const chat = { channelId: marker };
  const posted = { at: 12, outcome: { ok: true as const, channel: marker, ts: marker } };
  const alert = {
    dedupKey: marker,
    title: marker,
    status: "firing",
    severity: "high",
    labels: { team: marker },
    link: null,
  };
  const good = { at: 13, alert };
  const view = [
    webhookHealth({ ...webhook, url: "http://receiver.example.com/" + marker }),
    slackHealth(chat, [
      { at: 14, outcome: { ok: false, error: marker, reason: "not_authorized", retryable: false } },
      posted,
    ]),
    inboundHealth([{ at: 15, alert: { ...alert, severity: marker } }, good]),
  ];
  expect(view).toEqual([
    { connector: "webhook", lastSuccess: null, category: "configuration", next: "check_endpoint" },
    { connector: "slack", lastSuccess: 12, category: "not_authorized", next: "reconnect" },
    { connector: "inbound", lastSuccess: 13, category: "malformed", next: "check_mapping" },
  ]);
  expect(JSON.stringify(view)).not.toContain(marker);
  expect(webhookHealth(webhook).category).toBe("unknown");
  expect(slackHealth({ channelId: null }, []).next).toBe("choose_channel");
  expect(slackHealth(chat, [posted])).toMatchObject({ category: "healthy", lastSuccess: 12 });
  expect(inboundHealth([]).lastSuccess).toBeNull();
  expect(inboundHealth([good])).toMatchObject({ category: "healthy", lastSuccess: 13 });
});
