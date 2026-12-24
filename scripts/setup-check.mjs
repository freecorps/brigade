// A rerunnable, read-only companion to setup:first-user and setup:relay. Confirm private steps
// on the dashboard. Neither owner credentials nor a copy of the relay's keys belong in this process.
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

function origin(value) {
  if (!value || !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value) || !URL.canParse(value)) return;
  return new URL(value).origin;
}

function compatible(version, minimum) {
  const valid = (value) => typeof value === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);
  if (!valid(version) || !valid(minimum)) return false;
  const required = minimum.split(".").map(Number);
  for (const [i, n] of version.split(".").map(Number).entries()) {
    if (n !== required[i]) return n > required[i];
  }
  return true;
}

export async function check(options, fetcher = fetch) {
  const dashboard = origin(options.url);
  if (!dashboard)
    return { step: "domain", next: "Use the final HTTPS dashboard origin without a path." };
  async function probe(path) {
    try {
      const response = await fetcher(dashboard + "/api/" + path, {
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { Accept: "application/json" },
      });
      if (response.status === 200) return await response.json();
    } catch {
      // Don't echo a remote response, URL or error containing customer data.
    }
    return undefined;
  }

  const config = await probe("config");
  if (config?.brigade?.api !== 1)
    return {
      step: "config",
      next: "Check DNS, the web Worker API binding and the instance API version (expected 1).",
    };
  const session = await probe("auth/get-session");
  if (session !== null)
    return {
      step: "auth",
      next: "Check BETTER_AUTH_SECRET, migrations and DASHBOARD_URL. Anonymous get-session must return JSON null.",
    };
  if (!options.owner)
    return {
      step: "owner",
      next: "Sign in and open the intended workspace. On an empty instance run setup:first-user once, then confirm with --owner.",
    };

  if (options.email === "off") {
    if (config.signUp !== "closed" || config.requireVerifiedEmail !== false)
      return {
        step: "email",
        next: "Close sign-up and disable mandatory verification before running without email.",
      };
  } else if (options.email !== "verified" || config.signUpClosedBy === "no_email") {
    return {
      step: "email",
      next: "Verify an invitation arrives and pass --email verified, or choose --email off for closed sign-up without mail.",
    };
  }
  const fallback =
    options.email === "verified"
      ? "Use the dashboard and configured email fallback for eligible missed pages."
      : "Use the dashboard. Email fallback is unavailable.";
  if (options.mobile === "off")
    return { step: "complete", mobile: "disabled", receipt: "unavailable", fallback };
  if (!["relay", "direct"].includes(options.mobile))
    return {
      step: "mobile",
      next: "Choose --mobile relay, direct (the default instance of your own build) or off.",
      fallback,
    };
  if (options.mobile === "relay") {
    const relay = origin(config.relay?.origin);
    if (!relay || !config.relay?.instance)
      return {
        step: "relay",
        next: "Run vp run setup:relay or resume it with the existing instance key. Recheck after the config cache expires.",
        fallback,
      };
    if (origin(options.relay) !== relay)
      return {
        step: "app",
        next: "Choose the matching app build and pass its relay origin with --relay.",
        fallback,
      };
  }
  if (!compatible(options.app, config.brigade.minApp))
    return {
      step: "app",
      next: "Install a supported build and pass --app MAJOR.MINOR.PATCH. Check brigade.minApp in /api/config.",
      fallback,
    };
  const health = await probe("health/paging");
  // The public probe omits reasons. Only an operator can distinguish a missing relay
  // on a direct-only installation from a stalled pipeline in the signed-in health view.
  const directOnly = options.mobile === "direct" && !config.relay && health?.status === "degraded";
  if (health?.status !== "ok" && !(directOnly && options["relay-absent-only"]))
    return {
      step: "paging",
      next: directOnly
        ? "Check the signed-in /api/health/paging response. Add --relay-absent-only if relay_not_configured is the sole reason."
        : "Check Phones and pages and the watchdog. Wait for a healthy beat.",
      fallback,
    };
  if (!options.registered)
    return {
      step: "registration",
      next: "Pair the phone, allow notifications and confirm this workspace's registration with --registered.",
      fallback,
    };
  if (!options.received)
    return {
      step: "receipt",
      receipt: "unknown",
      next: "Run the isolated test incident drill. Pass --received only after observing delivery for this device.",
      fallback,
    };
  return {
    step: "complete",
    mobile: options.mobile,
    paging: health.status,
    receipt: "operator-confirmed",
    fallback,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      owner: { type: "boolean" },
      email: { type: "string" },
      mobile: { type: "string" },
      app: { type: "string" },
      relay: { type: "string" },
      registered: { type: "boolean" },
      "relay-absent-only": { type: "boolean" },
      received: { type: "boolean" },
    },
  });
  const result = await check(values);
  console.log(JSON.stringify(result, null, 2));
  if (result.step !== "complete") process.exitCode = 1;
}
