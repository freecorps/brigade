import { withDeadline } from "@/lib/relay";

export type PageTestResult = "received" | "unknown" | "unavailable" | "failed";

/** Send once. Only poll for the receipt of that attempt, even if the provider timed out. */
export async function checkPage(
  post: (check?: string) => Promise<{ check?: string; received?: number | null; error?: string }>,
  active: () => boolean,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 2000)),
): Promise<PageTestResult> {
  try {
    const first = await post();
    if (first.error === "not_configured") return "unavailable";
    if (!first.check) return "failed";
    for (let i = 0; i < 10 && active(); i++) {
      await wait();
      if (!active()) break;
      const status = await post(first.check);
      if (typeof status.received === "number") return "received";
      if (status.error) break;
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function pageTestRequest(
  origin: string,
  cookie: string,
  workspaceId: string,
  id: string,
  locale: string,
) {
  return (check?: string) =>
    withDeadline(check ? 4000 : 15000, async (signal) => {
      const response = await fetch(origin + "/api/devices/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ workspaceId, id, locale, check }),
        signal,
      });
      const data: unknown = await response.json();
      if (!data || typeof data !== "object") throw new Error("Invalid page test response");
      if (!response.ok)
        return {
          error: Reflect.get(data, "error") === "not_configured" ? "not_configured" : "failed",
        };
      return data as { check?: string; received?: number | null };
    });
}
