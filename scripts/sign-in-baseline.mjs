// Disposable setup runs only. A callback identifies one attempt across retries, with no persistent ID.
export function baseline({ enabled = false, clock = () => performance.now() } = {}) {
  const groups = new Map();
  function start(method, platform) {
    if (
      !enabled ||
      !["password", "qr"].includes(method) ||
      !["ios", "android", "web"].includes(platform)
    )
      return () => {};
    const key = method + "/" + platform;
    if (!groups.has(key)) groups.set(key, { method, platform, attempts: [] });
    const attempt = { submissions: 0 };
    groups.get(key).attempts.push(attempt);
    return (stage) => {
      try {
        const now = clock();
        if (!Number.isFinite(now) || now < (attempt.last ?? 0)) return;
        attempt.last = now;
        if (stage === "submit" && attempt.ready === undefined) {
          attempt.submissions++;
          attempt.start ??= now;
          delete attempt.session;
        }
        if (attempt.start === undefined) return;
        const elapsed = now - attempt.start;
        if (stage === "expired" && attempt.ready === undefined) delete attempt.session;
        if (stage === "session") attempt.session ??= elapsed;
        if (stage === "ready" && attempt.session !== undefined) attempt.ready ??= elapsed;
        if (stage === "registered" && attempt.ready !== undefined) attempt.registered ??= elapsed;
        if (stage === "receipt" && attempt.registered !== undefined) attempt.receipt ??= elapsed;
      } catch {
        // Measurement is best effort. Never interrupt a setup run because its clock failed.
      }
    };
  }

  function report() {
    return Array.from(groups.values(), ({ method, platform, attempts }) => {
      const times = (stage) => attempts.map((a) => a[stage]).filter((t) => t !== undefined);
      const destinationMs = times("ready");
      const firstPageMs = times("receipt");
      const registered = times("registered").length;
      return {
        method,
        platform,
        attempts: attempts.length,
        submissions: attempts.reduce((sum, a) => sum + a.submissions, 0),
        sessions: times("session").length,
        completionWithinTwoMinutes:
          destinationMs.filter((ms) => ms <= 120_000).length / attempts.length,
        destinationMs,
        registered,
        firstPageMs,
        receiptUnknown: registered - firstPageMs.length,
      };
    });
  }
  return { start, report };
}
