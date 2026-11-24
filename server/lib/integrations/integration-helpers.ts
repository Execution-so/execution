/**
 * integration-helpers.ts
 *
 * Lightweight URL builders for external integration entities.
 * Used by the citation validator to resolve browse/deep-link URLs.
 *
 * Design contract:
 *  - Each function reads the workspace integration row from DB via getIntegrationByType.
 *  - Returns null (never throws) when:
 *    • Integration is not active / not found
 *    • Required config fields are missing
 *    • Any DB error occurs
 *  Callers (citation validator) treat null as "keep citation, display as text-only chip".
 */

import { getIntegrationByType } from "../../storage";

// ---------------------------------------------------------------------------
// Jira
// ---------------------------------------------------------------------------

/**
 * Returns the Atlassian browse URL for a Jira issue key.
 *
 * LIMITATION: The integration config stores `cloudId` (a UUID) and `cloudName`
 * (the display name, e.g. "Acme Corp") but NOT the site subdomain
 * (e.g. "acme" in "acme.atlassian.net"). These are different values — the
 * display name cannot be safely slugified into the subdomain without an API
 * call (GET /oauth/token/accessible-resources returns `url` field with the
 * actual site URL, but that would be a live network call at validation time).
 *
 * For now this function returns null, relying on the URL captured at tool-call
 * time (stored as `evidence.external_url` in the citation evidence map).
 * If in the future `siteUrl` is stored in the integration config during OAuth,
 * this helper can be updated to construct the URL from that field.
 */
export async function getJiraBrowseUrl(
  workspaceId: string,
  _key: string,
): Promise<string | null> {
  try {
    const integration = await getIntegrationByType(workspaceId, "jira");
    if (!integration || integration.status !== "active") return null;

    // config shape: { cloudId, cloudName, projects }
    // We do NOT have the site subdomain — siteUrl is not stored at OAuth time.
    // Return null; caller falls back to evidence.external_url captured at tool-call time.
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Linear
// ---------------------------------------------------------------------------

/**
 * Returns the Linear issue URL.
 *
 * Linear issue URLs follow the pattern:
 *   https://linear.app/<org-slug>/issue/<identifier>
 *
 * The `identifier` (e.g. "ENG-123") is what the citation row_id stores.
 * The org slug is derived from `config.organization.name` — lowercased and
 * kebab-cased (Linear enforces this at org creation time).
 *
 * Note: if the org name contains characters outside [a-z0-9-], the derived
 * slug may differ from the actual Linear URL slug. In that case, null is
 * returned and the validator uses the URL captured at tool-call time.
 */
export async function getLinearIssueUrl(
  workspaceId: string,
  id: string,
): Promise<string | null> {
  try {
    const integration = await getIntegrationByType(workspaceId, "linear");
    if (!integration || integration.status !== "active") return null;

    const config = integration.configuration as Record<string, any> | null;
    const orgName: string | undefined = config?.organization?.name;
    if (!orgName) return null;

    // Derive org slug: lowercase + replace non-alphanumeric runs with "-"
    const orgSlug = orgName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    if (!orgSlug) return null;

    return `https://linear.app/${orgSlug}/issue/${id}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// ClickUp
// ---------------------------------------------------------------------------

/**
 * Returns the ClickUp task URL.
 *
 * ClickUp task URLs use a simple global pattern with no team-specific segment:
 *   https://app.clickup.com/t/<taskId>
 *
 * The integration status is checked for active, but no config fields are needed.
 */
export async function getClickUpTaskUrl(
  workspaceId: string,
  id: string,
): Promise<string | null> {
  try {
    const integration = await getIntegrationByType(workspaceId, "clickup");
    if (!integration || integration.status !== "active") return null;

    return `https://app.clickup.com/t/${id}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------

/**
 * Returns the Slack channel deep-link URL.
 *
 * LIMITATION: Slack channel URLs follow the pattern:
 *   https://<teamDomain>.slack.com/archives/<channelId>
 *
 * The integration config stores `teamId` and `teamName` (from the OAuth token
 * response) but NOT `teamDomain` (the subdomain used in deep-link URLs).
 * These are different: teamName might be "Acme Corp" while the domain is "acme".
 *
 * Without the domain, we cannot construct a valid URL. This function returns
 * null, relying on the URL captured at tool-call time via evidence.external_url.
 * If in the future `teamDomain` is stored during Slack OAuth, update this helper.
 */
export async function getSlackChannelUrl(
  workspaceId: string,
  _channelId: string,
): Promise<string | null> {
  try {
    const integration = await getIntegrationByType(workspaceId, "slack");
    if (!integration || integration.status !== "active") return null;

    // teamDomain is not stored in config — cannot construct URL without API call.
    return null;
  } catch {
    return null;
  }
}
