// The one place an integration's OAuth credentials get decrypted and, when
// the access token is about to expire, refreshed and persisted.
//
// Before this module, jira-sync, linear-sync, the initiatives sync route and
// agent-router each ran that dance on their own with no coordination (H14,
// code review 2026-07-07). Atlassian rotates refresh tokens (single use), so
// two callers refreshing at once meant the loser's refresh failed and marked
// the row status: "error" - possibly after the winner had already stored
// fresh credentials - and every credential getter requires "active", so the
// integration stayed dead until a manual reconnect. Two guards close that:
//   1. one refresh in flight per integration id within this process; later
//      callers await the same promise (single Railway instance today);
//   2. a failed refresh re-reads the row before giving up: credentials that
//      changed since we started are the winner's, use them.
// The refresh response is also merged over the stored credentials instead of
// replacing them, so a provider that omits refresh_token does not lose it
// (M12).
import {
  decryptCredentials,
  encryptCredentials,
  refreshAccessToken,
  tokenNeedsRefresh,
} from "./oauth-helpers";
import { getIntegrationByType } from "../../storage";
import { updateIntegrationInWorkspace } from "../../storage-scoped";

export interface IntegrationCredentialSource {
  id: string;
  workspaceId: string;
  integrationType: string;
  credentials: unknown; // text column; the Drizzle row type says unknown
}

type Credentials = Record<string, any>;

// ponytail: in-process single flight; a per-row DB lock if the app ever runs
// more than one instance.
const inFlight = new Map<string, Promise<Credentials | null>>();

function decryptOrNull(encrypted: unknown): Credentials | null {
  if (typeof encrypted !== "string" || !encrypted) return null;
  try {
    return decryptCredentials(encrypted);
  } catch {
    return null;
  }
}

/**
 * Decrypted credentials that are valid right now, or null. Null means the
 * caller should treat the integration as disconnected: either the stored
 * blob could not be decrypted (row untouched) or the refresh failed with
 * nobody else having refreshed meanwhile (row marked status: "error").
 */
export async function getFreshCredentials(
  integration: IntegrationCredentialSource,
): Promise<Credentials | null> {
  const stored = decryptOrNull(integration.credentials);
  if (!stored) return null;
  if (!tokenNeedsRefresh(stored)) return stored;

  const existing = inFlight.get(integration.id);
  if (existing) return existing;

  const run = (async (): Promise<Credentials | null> => {
    const refreshed = await refreshAccessToken(integration.integrationType, stored.refresh_token);
    if (refreshed) {
      const merged = { ...stored, ...refreshed };
      await updateIntegrationInWorkspace(integration.id, integration.workspaceId, {
        credentials: encryptCredentials(merged),
      });
      return merged;
    }

    // Our single-use refresh token may have been spent by a concurrent
    // refresher that already stored its result. Re-read before giving up.
    const current = await getIntegrationByType(integration.workspaceId, integration.integrationType);
    if (current && current.id === integration.id && current.credentials !== integration.credentials) {
      const theirs = decryptOrNull(current.credentials);
      if (theirs && !tokenNeedsRefresh(theirs)) return theirs;
    }

    await updateIntegrationInWorkspace(integration.id, integration.workspaceId, { status: "error" });
    return null;
  })().finally(() => {
    inFlight.delete(integration.id);
  });

  inFlight.set(integration.id, run);
  return run;
}
