/**
 * The one table of what each tier gets. It is the pricing table in code, so a
 * promise on the pricing page is a row here and a row here is read by a guard
 * somewhere. The server adds the Pace budgets in
 * `server/lib/billing/tier-config.ts`; the client reads this file to say what
 * a tier adds.
 *
 * Code name   Sold as
 * free        Cloud Free
 * pro         Cloud Team
 * pro_plus    Cloud Business
 * enterprise  Enterprise (not sold today)
 *
 * What a given workspace has is the server's answer (`workspace.features`),
 * never a lookup here: a self-hosted install gets the Free column whatever
 * tier its row stores.
 */

export const TIERS = ["free", "pro", "pro_plus", "enterprise"] as const;
export type SubscriptionTier = (typeof TIERS)[number];

export const TIER_NAMES: Record<SubscriptionTier, string> = {
  free: "Free",
  pro: "Team",
  pro_plus: "Business",
  enterprise: "Enterprise",
};

/** The name a tier is sold under. An unknown value reads as Free, like the server's lookup. */
export function tierName(tier: string | null | undefined): string {
  return TIER_NAMES[tier as SubscriptionTier] ?? TIER_NAMES.free;
}

/**
 * One row per feature, one column per tier, in the order of TIERS:
 * Free, Team, Business, Enterprise. A higher tier never loses what a lower
 * one has (tier-config.test.ts holds every row to that).
 */
export const FEATURE_MATRIX = {
  // Work tools. GitHub, Linear and Jira connect on every tier.
  githubIntegration: [true, true, true, true], // GitHub App, repositories mapped to initiatives
  aiCommitMapping: [true, true, true, true], // pull requests mapped to Key Results, when asked
  slackBot: [false, true, true, true], // Slack: the bot, alerts and digests land there
  composioApps: [false, false, true, true], // the app catalog beyond the native connectors
  signalsFabric: [false, false, true, true], // tracked metrics, signal links, the value feed

  // Agent access: the API, the MCP server and the CLI.
  controlPlaneApi: [true, true, true, true],

  // Goals and teams. The team count is maxTeams, below; each team a tier
  // allows has its dashboard, so the Team page has no row of its own.
  subPlans: [false, true, true, true],
  crossPlanLinks: [false, true, true, true], // Key Result relationships across plans

  // Views
  strategyRooms: [false, true, true, true], // rooms and the decision log
  strategyMap: [false, false, true, true],
  predictiveIntelligence: [false, false, true, true], // Key Result and capacity forecasts

  // Pace
  paceMemory: [false, true, true, true],
  paceNarratives: [false, true, true, true], // dashboard, plan, Key Result and drift narratives
  agentActions: [false, true, true, true], // writes to other tools, each one approved (maxAgentActionsPerMonth)
  fridayDigest: [false, true, true, true],
  watchRules: [false, true, true, true], // Pace watches a Key Result, initiative or plan between conversations (maxWatchRules)

  // Drift. Free keeps the simple rules (stale check-ins, blocked work).
  driftRadarBasic: [false, true, true, true], // goal and execution drift
  driftRadarAlerts: [false, true, true, true], // alerts by Slack, email and in the app
  driftRadarFull: [false, false, true, true], // adds focus and momentum drift
  paceFocusTagging: [false, false, true, true], // Pace messages classified for the focus drift signal
  paceNightlyCycle: [false, false, true, true], // the nightly brain and its morning cards

  // Strategy Graph and Documents
  strategyGraph: [false, false, true, true],
  documents: [false, false, true, true],

  // Admin
  auditLog: [false, true, true, true], // the audit log in Settings; every tier still records it
} as const satisfies Record<string, readonly [boolean, boolean, boolean, boolean]>;

export type TierFeature = keyof typeof FEATURE_MATRIX;

/** Counts a tier allows. -1 is unlimited, 0 is none. */
export const TIER_LIMITS: Record<SubscriptionTier, { maxTeams: number; maxAgentActionsPerMonth: number; maxWatchRules: number; maxAgentMembers: number }> = {
  free: { maxTeams: 1, maxAgentActionsPerMonth: 0, maxWatchRules: 0, maxAgentMembers: 1 },
  pro: { maxTeams: 3, maxAgentActionsPerMonth: 50, maxWatchRules: 10, maxAgentMembers: 5 },
  pro_plus: { maxTeams: -1, maxAgentActionsPerMonth: -1, maxWatchRules: -1, maxAgentMembers: -1 },
  enterprise: { maxTeams: -1, maxAgentActionsPerMonth: -1, maxWatchRules: -1, maxAgentMembers: -1 },
};

export function tierIncludes(tier: SubscriptionTier, feature: TierFeature): boolean {
  return FEATURE_MATRIX[feature][TIERS.indexOf(tier)];
}

/** The lowest tier that includes a feature: where an upgrade prompt for it points. */
export function firstTierWith(feature: TierFeature): SubscriptionTier {
  return TIERS[FEATURE_MATRIX[feature].indexOf(true)];
}
