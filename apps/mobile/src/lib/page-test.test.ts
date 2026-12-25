import { expect, test, vi } from "vite-plus/test";
import { checkPage } from "./page-test";

const active = () => true;
const tick = () => Promise.resolve();

test("provider acceptance alone leaves delivery unknown, without resending", async () => {
  const post = vi.fn(async (check?: string) =>
    check ? { received: null } : { check: "one", accepted: true },
  );
  expect(await checkPage(post, active, tick)).toBe("unknown");
  expect(post.mock.calls.filter(([key]) => !key)).toHaveLength(1);
  expect(post.mock.calls.slice(1).every(([key]) => key === "one")).toBe(true);
});

test("a receipt after a provider timeout confirms only this retry", async () => {
  const post = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ check: "two", accepted: false })
    .mockResolvedValueOnce({ received: 123 });
  expect(await checkPage(post, active, tick)).toBe("unknown");
  expect(await checkPage(post, active, tick)).toBe("received");
  expect(post).toHaveBeenLastCalledWith("two");
});

test("a missing push route and leaving the workspace stop polling", async () => {
  expect(await checkPage(async () => ({ error: "not_configured" }), active, tick)).toBe(
    "unavailable",
  );
  const post = vi.fn(async () => ({ check: "one" }));
  let live = true;
  await checkPage(
    post,
    () => live,
    async () => {
      live = false;
    },
  );
  expect(post).toHaveBeenCalledTimes(1);
});
