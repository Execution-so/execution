/**
 * F3 17A: a nightly card is an agent action whose payload says it came from
 * the nightly cycle. Only workspace owners may see or act on one; everyone
 * else gets a 404 from the routes, as if the row did not exist. Other
 * proposals keep the general approval rule.
 */
export const NIGHTLY_CYCLE_SOURCE = "nightly_cycle";

export function isNightlyCard(actionPayload: unknown): boolean {
  return (actionPayload as { source?: unknown } | null)?.source === NIGHTLY_CYCLE_SOURCE;
}

export function canActOnNightlyCard(workspaceRole: string | undefined): boolean {
  return workspaceRole === "owner";
}
