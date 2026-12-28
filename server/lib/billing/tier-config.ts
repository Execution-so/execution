/**
 * What each tier gets on this server: the features and counts of
 * `shared/tiers.ts` (the pricing table in code) plus the Pace budgets, which
 * read the environment and so live here.
 *
 * A self-hosted install has no tiers: it gets the Free column, see
 * SELF_HOST_CONFIG.
 */

import {
  TIERS,
  TIER_NAMES,
  TIER_LIMITS,
  FEATURE_MATRIX,
  type SubscriptionTier,
  type TierFeature,
} from "@shared/tiers";

export type { SubscriptionTier, TierFeature };

function featuresOf(tier: SubscriptionTier): Record<TierFeature, boolean> {
  const column = TIERS.indexOf(tier);
  return Object.fromEntries(
    Object.entries(FEATURE_MATRIX).map(([feature, row]) => [feature, row[column]]),
  ) as Record<TierFeature, boolean>;
}

export interface TierConfig {
  name: string;
  displayName: string;
  /** Weighted Pace tokens a month (the fast model counts once, the engine five times). */
  monthlyTokenBudget: number;
  overageCapMultiplier: number; // max overage = budget * multiplier
  maxTeams: number; // -1 = unlimited
  maxAgentActionsPerMonth: number; // -1 = unlimited, 0 = none
  maxWatchRules: number; // rules a workspace may keep, paused ones too; -1 = unlimited, 0 = none
  maxAgentMembers: number; // active agent members (decision 0015); -1 = unlimited
  // F3: weighted tokens of background model work (nightly narrative + cycle)
  // allowed per workspace per UTC day; separate from the monthly chat budget.
  nightlyBackgroundTokenCap: number;
  features: Record<TierFeature, boolean>;
}

const envInt = (name: string, fallback: number) => parseInt(process.env[name] || String(fallback), 10);

const base = (tier: SubscriptionTier) => ({
  name: tier,
  displayName: TIER_NAMES[tier],
  ...TIER_LIMITS[tier],
  features: featuresOf(tier),
});

// Pace budgets. A production chat answer costs about 2,100 weighted tokens on
// average and 3,100 at the 90th percentile (30 days to 2026-11-30, prompt
// cache on), so Free's 125,000 is about 50 answers a month (decision 0013).
// Team and Business were sized at 8,000 an answer on the dev sample, so they
// buy more than the 500 and 1,500 answers planned. Each has an env override.
const TIER_CONFIGS: Record<SubscriptionTier, TierConfig> = {
  free: {
    ...base("free"),
    monthlyTokenBudget: envInt("FREE_TOKEN_BUDGET", 125_000),
    overageCapMultiplier: 0, // no overage allowed
    nightlyBackgroundTokenCap: envInt("FREE_NIGHTLY_BG_CAP", 15_000),
  },
  pro: {
    ...base("pro"),
    monthlyTokenBudget: envInt("PRO_TOKEN_BUDGET", 4_000_000),
    overageCapMultiplier: 2.0, // can use up to 2x budget as overage
    nightlyBackgroundTokenCap: envInt("PRO_NIGHTLY_BG_CAP", 80_000),
  },
  pro_plus: {
    ...base("pro_plus"),
    monthlyTokenBudget: envInt("PRO_PLUS_TOKEN_BUDGET", 12_000_000),
    overageCapMultiplier: 1.5, // tighter cap since budget is higher
    nightlyBackgroundTokenCap: envInt("PRO_PLUS_NIGHTLY_BG_CAP", 110_000),
  },
  enterprise: {
    ...base("enterprise"),
    monthlyTokenBudget: envInt("ENTERPRISE_TOKEN_BUDGET", 40_000_000),
    overageCapMultiplier: 2.0,
    nightlyBackgroundTokenCap: envInt("ENTERPRISE_NIGHTLY_BG_CAP", 120_000),
  },
};

/** True on a self-hosted install. Unset means Cloud, so prod needs no new variable. */
export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED === "true";
}

/**
 * Self-host replaces every tier with the Free column: free features and one
 * team. Token budgets are not enforced, see meterMode in token-tracker.ts.
 */
const SELF_HOST_CONFIG: TierConfig = {
  ...TIER_CONFIGS.free,
  name: "self_host",
  displayName: "Self-hosted",
};

export function getTierConfig(tier: SubscriptionTier): TierConfig {
  if (isSelfHosted()) return SELF_HOST_CONFIG;
  return TIER_CONFIGS[tier] || TIER_CONFIGS.free;
}

export function isTierFeatureEnabled(tier: SubscriptionTier, feature: TierFeature): boolean {
  const config = getTierConfig(tier);
  return config.features[feature] ?? false;
}

// Native connectors that are not on every tier. Linear and Jira are; GitHub
// connects through its App. ClickUp sits with the app catalog, where its
// connection is moving (the native one retires).
export const CONNECTOR_FEATURE: Record<string, TierFeature | undefined> = {
  slack: "slackBot",
  clickup: "composioApps",
};

const EVERY_TIER_CONNECTORS = ["github", "linear", "jira"];

/**
 * The feature a tier lacks for a catalog entry, or undefined when the tier
 * connects it. Anything that is not a native connector comes through the app
 * catalog.
 */
export function connectorLockedBy(tier: SubscriptionTier, catalogKey: string): TierFeature | undefined {
  if (EVERY_TIER_CONNECTORS.includes(catalogKey)) return undefined;
  const feature = CONNECTOR_FEATURE[catalogKey] ?? "composioApps";
  return isTierFeatureEnabled(tier, feature) ? undefined : feature;
}

/** The tiers that include a feature, for a job that selects its workspaces by tier. None on self-host for a paid feature. */
export function tiersWithFeature(feature: TierFeature): SubscriptionTier[] {
  return TIERS.filter((tier) => isTierFeatureEnabled(tier, feature));
}

/** The trial is two weeks of Cloud Team, with Team's Pace budget. */
export const TRIAL_CONFIG = {
  durationDays: 14,
  tier: "pro" as SubscriptionTier,
  tokenBudget: TIER_CONFIGS.pro.monthlyTokenBudget,
  overageCapMultiplier: TIER_CONFIGS.pro.overageCapMultiplier,
};

/** Warning/exhaustion thresholds */
export const BUDGET_THRESHOLDS = {
  warningPercent: 80,
  exhaustedPercent: 100,
};
