import { describe, it, expect } from "vitest";
import { FEATURE_MATRIX, TIERS, TIER_LIMITS, TIER_NAMES, firstTierWith, tierIncludes, tierName, type TierFeature } from "./tiers";

const FEATURES = Object.keys(FEATURE_MATRIX) as TierFeature[];

describe("the shared tier table", () => {
  // fails_when=a stored tier the table does not know (or none) is shown as a paid plan
  it("reads an unknown or missing tier as Free", () => {
    expect(TIERS.map(tierName)).toEqual(["Free", "Team", "Business", "Enterprise"]);
    expect([tierName(null), tierName(undefined), tierName("legacy_gold")]).toEqual(["Free", "Free", "Free"]);
  });

  // protects=an upgrade prompt points at the cheapest plan that answers it;
  // fails_when=the prompt for a Team feature points at Business, or a feature has no tier at all (the lookup would be undefined).
  it("finds the lowest tier with each feature", () => {
    for (const feature of FEATURES) {
      const first = firstTierWith(feature);
      expect(TIERS, feature).toContain(first);
      expect(tierIncludes(first, feature), feature).toBe(true);
      const below = TIERS[TIERS.indexOf(first) - 1];
      if (below) expect(tierIncludes(below, feature), feature).toBe(false);
    }
    expect(firstTierWith("githubIntegration")).toBe("free");
    expect(firstTierWith("slackBot")).toBe("pro");
    expect(firstTierWith("strategyGraph")).toBe("pro_plus");
  });

  // fails_when=a tier is added to TIERS without a name or its limits (the client would print undefined)
  it("names and limits every tier", () => {
    for (const tier of TIERS) {
      expect(TIER_NAMES[tier], tier).toBeTruthy();
      expect(TIER_LIMITS[tier], tier).toEqual({ maxTeams: expect.any(Number), maxAgentActionsPerMonth: expect.any(Number), maxWatchRules: expect.any(Number), maxAgentMembers: expect.any(Number) });
    }
  });
});
