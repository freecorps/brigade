import type { Membership } from "./workspaces";

/** Only on this tab's sign-in history entry. Replacing the entry consumes the destination. */
export type IncidentReturn = { number: number; why?: string; workspaceId?: string };

declare module "@tanstack/react-router" {
  interface HistoryState {
    incident?: IncidentReturn;
  }
}

export function incidentSearch(why: unknown): { why?: string } {
  return typeof why === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(why) ? { why } : {};
}

export function readIncident(value: IncidentReturn | undefined): IncidentReturn | undefined {
  if (!value || !Number.isSafeInteger(value.number) || value.number < 1) return;
  const { number, workspaceId, why } = value;
  if (workspaceId !== undefined && (typeof workspaceId !== "string" || !workspaceId)) return;
  return { number, workspaceId, ...incidentSearch(why) };
}

/** A revoked workspace must never fall through to the same number in a different one. */
export function incidentChoices(target: IncidentReturn, memberships: Membership[]) {
  return target.workspaceId
    ? memberships.filter((one) => one.id === target.workspaceId)
    : memberships;
}
