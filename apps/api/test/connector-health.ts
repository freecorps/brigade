// Read-only diagnostic prototype. Only safe, closed categories and observed times leave this projection.
import {
  alertIssues,
  webhookTargetProblem,
  type WebhookRow,
  type SlackRow,
} from "@freecorps/brigade-schema";
import type { SlackJobOutcome } from "../src/slack.ts";

const actions = {
  unknown: "send_test",
  healthy: "none",
  configuration: "check_endpoint",
  disabled: "review_and_enable",
  unavailable: "verify_recovery_before_replay",
  no_channel: "choose_channel",
  not_authorized: "reconnect",
  rate_limited: "wait_for_retry",
  undelivered: "check_delivery_log",
  malformed: "check_mapping",
} as const;

type Category = keyof typeof actions;

function health(
  connector: "webhook" | "slack" | "inbound",
  lastSuccess: number | null,
  category: Category,
) {
  return { connector, lastSuccess, category, next: actions[category] };
}

export function webhookHealth(row: Pick<WebhookRow, "recent" | "enabled" | "url">) {
  const lastSuccess = row.recent.find((attempt) => attempt.ok)?.at ?? null;
  const latest = row.recent[0];
  function category(): Category {
    if (webhookTargetProblem(row.url)) return "configuration";
    if (!row.enabled) return "disabled";
    if (!latest) return "unknown";
    if (latest.ok) return "healthy";
    if (latest.status === 401 || latest.status === 403) return "not_authorized";
    if (latest.status === 429) return "rate_limited";
    if (latest.error === "network" || latest.error === "timeout" || (latest.status ?? 0) >= 500)
      return "unavailable";
    return "configuration";
  }
  return health("webhook", lastSuccess, category());
}

// Slack results and inbound validation observations are supplied newest first for one connection.
export function slackHealth(
  row: Pick<SlackRow, "revokedAt" | "channelId">,
  jobs: readonly { at: number; outcome: SlackJobOutcome }[],
) {
  const success = jobs.find((job) => job.outcome.ok)?.at ?? null;
  if (row.revokedAt != null) return health("slack", success, "not_authorized");
  if (!row.channelId) return health("slack", success, "no_channel");
  const last = jobs[0]?.outcome;
  if (!last) return health("slack", null, "unknown");
  return health("slack", success, last.ok ? "healthy" : last.reason);
}

export function inboundHealth(samples: readonly { at: number; alert: unknown }[]) {
  const success = samples.find((sample) => alertIssues(sample.alert).length === 0);
  if (!samples.length) return health("inbound", null, "unknown");
  return health("inbound", success?.at ?? null, success === samples[0] ? "healthy" : "malformed");
}
