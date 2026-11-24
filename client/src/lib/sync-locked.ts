import type { Initiative } from "@/hooks/use-api";

type SyncLockableInitiative = Pick<
  Initiative,
  "externalIntegrationType" | "externalIntegrationId"
>;

/**
 * Returns true when an initiative's dates are controlled by an external
 * integration (Linear, Jira, ClickUp). Dragging / resizing the bar is
 * disabled for locked initiatives.
 */
export function isInitiativeSyncLocked(i: SyncLockableInitiative): boolean {
  return Boolean(i.externalIntegrationType && i.externalIntegrationId);
}

/**
 * Returns a human-readable label for the integration source, or null when the
 * initiative is not sync-locked.
 */
export function syncLockedSource(
  i: SyncLockableInitiative,
): "Linear" | "Jira" | "ClickUp" | null {
  if (!isInitiativeSyncLocked(i)) return null;
  switch (i.externalIntegrationType) {
    case "linear":
      return "Linear";
    case "jira":
      return "Jira";
    case "clickup":
      return "ClickUp";
    default:
      return null;
  }
}
