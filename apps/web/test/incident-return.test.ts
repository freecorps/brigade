import { expect, test } from "vite-plus/test";
import { incidentChoices, readIncident } from "../src/lib/incident-return";
import type { Membership } from "../src/lib/workspaces";

const teams: Membership[] = ["west", "east"].map((id) => ({ id, name: id, role: "viewer" }));

test("independent sign-in entries can return to the same number in different workspaces", () => {
  const first = readIncident({ number: 12, why: "member-1", workspaceId: "east" })!;
  const second = readIncident({ number: 12, workspaceId: "west" })!;
  expect(incidentChoices(first, teams)).toEqual([teams[1]]);
  expect(incidentChoices(second, teams)).toEqual([teams[0]]);
  expect(first.why).toBe("member-1");
  expect(incidentChoices(first, teams.slice(0, 1))).toEqual([]);
  expect(incidentChoices({ number: 12 }, teams)).toEqual(teams);
});

test("history only carries a valid incident number and a member id", () => {
  for (const number of [0, -1, 1.1, Infinity, 2 ** 53])
    expect(readIncident({ number })).toBeUndefined();
  expect(readIncident({ number: 1, workspaceId: "" })).toBeUndefined();
  expect(readIncident({ number: 1, why: "/other" })).toEqual({ number: 1 });
  expect(readIncident(undefined)).toBeUndefined();
});
