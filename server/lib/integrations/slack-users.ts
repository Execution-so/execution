/**
 * Slack user resolution.
 *
 * Pace narrative compute proposes SLACK_SEND_DM actions citing internal
 * `users.id` UUIDs (e.g. for a drift finding's initiative owner). The Slack
 * `chat.postMessage` API requires a Slack-native user ID (the U… form), and
 * `users.slackUserId` is NOT a column on our `users` table (per the
 * slack_dm_eligible-workspace-only memory note). This helper bridges the
 * gap at action-proposal time by hitting Slack's `users.lookupByEmail` for
 * the owner's email.
 *
 * Fail-closed: any error / missing integration / unmatched email returns
 * `null` so callers can drop the proposed_action gracefully (chip won't
 * render rather than rendering a dead chip the executor can't dispatch).
 *
 * Slack rate limits `users.lookupByEmail` at Tier 3 (~50 req/min). At
 * closed-beta scale we're well under that; revisit caching if a
 * single-workspace narrative compute starts firing this dozens of times.
 */
import { getIntegrationByType } from "../../storage";
import { decryptCredentials } from "./oauth-helpers";

const LOOKUP_ENDPOINT = "https://slack.com/api/users.lookupByEmail";

interface SlackLookupResponse {
  ok: boolean;
  user?: { id: string };
  error?: string;
}

export async function resolveSlackUserIdByEmail(
  workspaceId: string,
  email: string,
): Promise<string | null> {
  if (!email || !email.trim()) return null;

  const integration = await getIntegrationByType(workspaceId, "slack");
  if (!integration || integration.status !== "active") return null;

  let accessToken: string | undefined;
  try {
    const creds = decryptCredentials(integration.credentials as string);
    accessToken = creds.access_token as string | undefined;
  } catch (err) {
    console.error("[slack-users] decrypt failed", { workspaceId, err });
    return null;
  }
  if (!accessToken) return null;

  try {
    const res = await fetch(
      `${LOOKUP_ENDPOINT}?email=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const data = (await res.json()) as SlackLookupResponse;
    if (!data.ok) {
      // Common values: users_not_found, missing_scope, invalid_auth, ratelimited.
      // All map to "we cannot DM this user right now" — drop the proposal.
      console.warn("[slack-users] lookupByEmail failed", {
        workspaceId,
        emailDomain: email.split("@")[1],
        error: data.error,
      });
      return null;
    }
    return data.user?.id ?? null;
  } catch (err) {
    console.error("[slack-users] lookupByEmail threw", {
      workspaceId,
      emailDomain: email.split("@")[1],
      err,
    });
    return null;
  }
}
