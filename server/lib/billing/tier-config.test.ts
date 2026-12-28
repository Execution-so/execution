import { describe, it, expect, vi, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isCloud } from "../../test-support/edition";
import {
  TRIAL_CONFIG,
  connectorLockedBy,
  getTierConfig,
  isSelfHosted,
  isTierFeatureEnabled,
  tiersWithFeature,
  type SubscriptionTier,
  type TierFeature,
} from "./tier-config";

const TIERS = ["free", "pro", "pro_plus", "enterprise"] as const;
const FEATURES = Object.keys(getTierConfig("free").features) as TierFeature[];
const tiersWith = (feature: TierFeature) => TIERS.filter((tier) => isTierFeatureEnabled(tier, feature));

describe("the pricing table", () => {
  // protects=the packaging approved on 2026-11-10, row by row;
  // fails_when=a feature moves to another tier without this table (and so the pricing page) being changed with it;
  // no_claim=nothing about a route or a job reading the flag: that is each guard's own test.
  it.each<[string, TierFeature[], SubscriptionTier]>([
    ["GitHub, pull request mapping and the API on every tier", ["githubIntegration", "aiCommitMapping", "controlPlaneApi"], "free"],
    ["Slack from Team", ["slackBot"], "pro"],
    ["Pace memory and narratives from Team", ["paceMemory", "paceNarratives"], "pro"],
    ["Drift Radar basics with alerts from Team", ["driftRadarBasic", "driftRadarAlerts"], "pro"],
    ["Pace actions in other tools from Team", ["agentActions"], "pro"],
    ["Strategy Rooms, sub-plans and cross-plan links from Team", ["strategyRooms", "subPlans", "crossPlanLinks"], "pro"],
    ["the Friday digest from Team", ["fridayDigest"], "pro"],
    ["watch rules from Team", ["watchRules"], "pro"],
    ["the audit log from Team", ["auditLog"], "pro"],
    ["the app catalog and the signals fabric from Business", ["composioApps", "signalsFabric"], "pro_plus"],
    ["the full radar and the nightly brain from Business", ["driftRadarFull", "paceFocusTagging", "paceNightlyCycle"], "pro_plus"],
    [
      "Strategy Graph, Documents, forecasts and Strategy Map from Business",
      ["strategyGraph", "documents", "predictiveIntelligence", "strategyMap"],
      "pro_plus",
    ],
  ])("%s", (_row, features, from) => {
    for (const feature of features) {
      expect(tiersWith(feature), feature).toEqual(TIERS.slice(TIERS.indexOf(from)));
    }
  });

  // fails_when=a flag is added to the matrix and no row above places it on a tier
  it("places every feature", () => {
    expect(FEATURES).toHaveLength(24);
  });

  // fails_when=a tier is sold as an upgrade and takes something away
  it("never takes from a higher tier what a lower one has", () => {
    for (const feature of FEATURES) {
      const held = TIERS.map((tier) => isTierFeatureEnabled(tier, feature));
      expect(held, feature).toEqual([...held].sort((a, b) => Number(a) - Number(b)));
    }
  });

  // protects=the limits on the table: 1, 3 and unlimited teams, 50 Pace actions a month on Team;
  // fails_when=a limit drifts from the table;
  // no_claim=nothing about the limit being enforced (tier-guard.gates.test.ts).
  it("limits teams and Pace actions as the table says", () => {
    const row = (pick: (tier: SubscriptionTier) => number) => TIERS.map(pick);
    expect(row((tier) => getTierConfig(tier).maxTeams)).toEqual([1, 3, -1, -1]);
    expect(row((tier) => getTierConfig(tier).maxAgentActionsPerMonth)).toEqual([0, 50, -1, -1]);
  });

  // protects=Cloud Free's Pace cap (decision 0013: 125,000 weighted tokens, about 50 answers a month) and "higher cap, highest cap" above it;
  // fails_when=Free's cap changes, a paid tier's budget is not above the tier below it, or Free is allowed overage.
  it("caps Pace on Free and raises the cap with each tier", () => {
    const budgets = TIERS.map((tier) => getTierConfig(tier).monthlyTokenBudget);
    expect(budgets[0]).toBe(125_000);
    expect(budgets).toEqual([...budgets].sort((a, b) => a - b));
    expect(new Set(budgets).size).toBe(TIERS.length);
    expect(getTierConfig("free").overageCapMultiplier).toBe(0);
  });

  // fails_when=the trial stops being Cloud Team, or gets a budget of its own that drifts from Team's
  it("makes the trial two weeks of Team", () => {
    expect(TRIAL_CONFIG.tier).toBe("pro");
    expect(TRIAL_CONFIG.durationDays).toBe(14);
    expect(TRIAL_CONFIG.tokenBudget).toBe(getTierConfig("pro").monthlyTokenBudget);
    expect(TRIAL_CONFIG.overageCapMultiplier).toBe(getTierConfig("pro").overageCapMultiplier);
  });

  // fails_when=the tiers go back to the old names on anything that reads the table
  it("names the tiers as they are sold", () => {
    expect(TIERS.map((tier) => getTierConfig(tier).displayName)).toEqual(["Free", "Team", "Business", "Enterprise"]);
  });

  // protects=the work tools row of the table: GitHub, Linear and Jira on every tier, Slack from Team, every other app from Business;
  // fails_when=a tool is locked on a tier that connects it, unlocked on one that is refused, or named with the wrong feature.
  it("says which feature a tier lacks for a tool, and nothing for a tool it connects", () => {
    const locked = (key: string) => TIERS.map((tier) => connectorLockedBy(tier, key));
    for (const key of ["github", "linear", "jira"]) expect(locked(key), key).toEqual([undefined, undefined, undefined, undefined]);
    expect(locked("slack")).toEqual(["slackBot", undefined, undefined, undefined]);
    for (const key of ["clickup", "notion", "hubspot"]) {
      expect(locked(key), key).toEqual(["composioApps", "composioApps", undefined, undefined]);
    }
  });
});

describe("nightly background cap per tier (F3)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  // protects=the default nightly background caps (spec 4.1, recalibrated from prod traces 2026-10-17 to 19: free 15k, pro 80k, pro_plus 110k, enterprise 120k);
  // fails_when=a default is changed or a tier loses its cap;
  // no_claim=nothing about whether the cap is enforced (background-budget.test.ts).
  it("has the spec defaults", () => {
    expect(getTierConfig("free").nightlyBackgroundTokenCap).toBe(15_000);
    expect(getTierConfig("pro").nightlyBackgroundTokenCap).toBe(80_000);
    expect(getTierConfig("pro_plus").nightlyBackgroundTokenCap).toBe(110_000);
    expect(getTierConfig("enterprise").nightlyBackgroundTokenCap).toBe(120_000);
  });

  // protects=the env override idiom for the caps and the budgets (calibration sets these in Railway);
  // fails_when=an env name is misspelled or the value is not parsed to an integer;
  // no_claim=nothing about the other tiers' env names.
  it("reads PRO_NIGHTLY_BG_CAP and FREE_TOKEN_BUDGET from the environment", async () => {
    vi.stubEnv("PRO_NIGHTLY_BG_CAP", "91000");
    vi.stubEnv("FREE_TOKEN_BUDGET", "123456");
    vi.resetModules();
    const fresh = await import("./tier-config");
    expect(fresh.getTierConfig("pro").nightlyBackgroundTokenCap).toBe(91_000);
    expect(fresh.getTierConfig("free").monthlyTokenBudget).toBe(123_456);
  });
});

describe("self-host mode", () => {
  afterEach(() => vi.unstubAllEnvs());

  // protects=the plan's "free features only" on self-host, whatever tier a row holds;
  // fails_when=a stored paid tier unlocks a paid feature or a second team;
  // no_claim=nothing about the paid code being absent from the public copy.
  it("gives every stored tier the Free column", () => {
    const free = getTierConfig("free").features;
    vi.stubEnv("SELF_HOSTED", "true");
    for (const tier of TIERS) {
      const config = getTierConfig(tier);
      expect(config.features).toEqual(free);
      expect(config.maxTeams).toBe(1);
      expect(config.maxAgentMembers).toBe(1);
      expect(isTierFeatureEnabled(tier, "githubIntegration")).toBe(true);
      expect(isTierFeatureEnabled(tier, "strategyRooms")).toBe(false);
    }
  });

  // protects=decision 0015's limits (Sohaib, 2026-12-02); fails_when=Team stops allowing 5 agents or Free more than one
  it("allows one agent member on Free, five on Team, any number above", () => {
    expect(getTierConfig("free").maxAgentMembers).toBe(1);
    expect(getTierConfig("pro").maxAgentMembers).toBe(5);
    expect(getTierConfig("pro_plus").maxAgentMembers).toBe(-1);
    expect(getTierConfig("enterprise").maxAgentMembers).toBe(-1);
  });

  // protects=the nightly jobs, which select their workspaces with tiersWithFeature;
  // fails_when=a self-hosted install becomes eligible for a paid nightly job.
  it("leaves the paid nightly jobs no tier to run for", () => {
    expect(tiersWithFeature("paceNightlyCycle")).toEqual(["pro_plus", "enterprise"]);
    expect(tiersWithFeature("paceNarratives")).toEqual(["pro", "pro_plus", "enterprise"]);
    vi.stubEnv("SELF_HOSTED", "true");
    expect(tiersWithFeature("paceNightlyCycle")).toEqual([]);
    expect(tiersWithFeature("paceNarratives")).toEqual([]);
  });

  // fails_when=a self-hosted row that stores a paid tier reads Slack or a catalog app as connectable
  it("locks every paid connector whatever tier the row stores", () => {
    vi.stubEnv("SELF_HOSTED", "true");
    expect(connectorLockedBy("enterprise", "slack")).toBe("slackBot");
    expect(connectorLockedBy("enterprise", "notion")).toBe("composioApps");
    expect(connectorLockedBy("enterprise", "linear")).toBeUndefined();
  });

  // protects=prod, which does not set the variable and must keep its tiers;
  // fails_when=unset or a non-"true" value switches a Cloud install to self-host.
  it("stays Cloud unless the value is exactly true", () => {
    expect(isSelfHosted()).toBe(false);
    expect(getTierConfig("pro_plus").name).toBe("pro_plus");
    vi.stubEnv("SELF_HOSTED", "TRUE");
    expect(isSelfHosted()).toBe(false);
  });
});

describe("the matrix is enforced", () => {
  // protects=a row no code asks about is packaging on paper: the feature is free for everyone;
  // fails_when=a feature is added or left with no reader in server code, or one listed here as unread gains a reader and the list goes stale;
  // no_claim=that the reader is the right guard on the right route (tier-guard.gates.test.ts). Cloud only: the public copy has no paid readers.
  it.runIf(isCloud)("every feature is asked for somewhere in server code, bar the one listed", () => {
    const NOT_READ_YET: TierFeature[] = [
      "strategyMap", // the map has no route of its own; the client hides its toggle (plan row 2.3)
    ];
    const server = fileURLToPath(new URL("../..", import.meta.url));
    const source = (readdirSync(server, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith("tier-config.ts"))
      .map((file) => readFileSync(join(server, file), "utf8"))
      .join("\n");
    const isRead = (feature: string) => source.includes(`"${feature}"`) || new RegExp(`\\.${feature}\\b`).test(source);
    expect(FEATURES.filter((feature) => !isRead(feature))).toEqual(NOT_READ_YET);
  });
});
