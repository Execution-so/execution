import { db } from "../../../db";
import { integrationCatalog } from "@shared/schema";

const NATIVE_SEED: Array<{
  catalogKey: string;
  displayName: string;
  category: "productivity" | "communication" | "engineering";
  capabilityBlurb: string;
  oauthScopesRequired: string[];
}> = [
  {
    catalogKey: "jira",
    displayName: "Jira",
    category: "productivity",
    capabilityBlurb: "Pace can search and create Jira issues against your projects",
    oauthScopesRequired: ["read:jira-work", "write:jira-work"],
  },
  {
    catalogKey: "linear",
    displayName: "Linear",
    category: "productivity",
    capabilityBlurb: "Pace can search and create Linear issues and read team velocity",
    oauthScopesRequired: ["read", "write"],
  },
  {
    catalogKey: "clickup",
    displayName: "ClickUp",
    category: "productivity",
    capabilityBlurb: "Pace can create tasks across your ClickUp spaces",
    oauthScopesRequired: [],
  },
  {
    catalogKey: "slack",
    displayName: "Slack",
    category: "communication",
    capabilityBlurb:
      "Pace can search channels and draft messages or DMs (always proposed for approval)",
    oauthScopesRequired: ["channels:read", "chat:write"],
  },
  {
    catalogKey: "github",
    displayName: "GitHub",
    category: "engineering",
    capabilityBlurb: "Pace can read PR + commit activity and compute repo velocity against KRs",
    oauthScopesRequired: [], // GitHub App handles scopes via installation
  },
];

/** Every native tool the product knows. An edition may connect fewer (`nativeTools` in the edition seam). */
export const NATIVE_KEYS = NATIVE_SEED.map((entry) => entry.catalogKey);

/**
 * Idempotent: uses ON CONFLICT DO NOTHING on catalog_key.
 * Run at app boot so the catalog always reflects the current native set.
 * D17 prep for Phase 2 browse tab + Phase 3 Composio catalog import.
 */
export async function seedNativeIntegrationCatalog(): Promise<void> {
  for (const entry of NATIVE_SEED) {
    await db
      .insert(integrationCatalog)
      .values({
        catalogKey: entry.catalogKey,
        substrate: "native",
        displayName: entry.displayName,
        category: entry.category,
        status: "supported_now",
        oauthScopesRequired: entry.oauthScopesRequired,
        supportedActions: [],
        capabilityBlurb: entry.capabilityBlurb,
      })
      .onConflictDoNothing({ target: integrationCatalog.catalogKey });
  }
}
