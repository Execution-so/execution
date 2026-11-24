import { afterEach, describe, expect, it, vi } from "vitest";
import { alignStoredTokenBudgets } from "./boot-provision";
import { getTierConfig } from "./lib/billing/tier-config";

/** A pool that records each statement and says two rows changed. */
function recordingPool() {
  const calls: { sql: string; params: unknown[] }[] = [];
  return {
    calls,
    query: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return { rowCount: 2 };
    }) as any,
  };
}

describe("alignStoredTokenBudgets", () => {
  afterEach(() => vi.unstubAllEnvs());

  // protects=workspaces that were given their tier's budget before the packaging changed the numbers;
  // fails_when=a tier is skipped, a budget set by hand is overwritten, or one tier's rows get another tier's budget;
  // no_claim=nothing about the statement running against Postgres (the CI boot of the provisioned database does that).
  it("moves a stored copy of the old tier budget to the new one, tier by tier, and nothing else", async () => {
    const pool = recordingPool();
    expect(await alignStoredTokenBudgets(pool)).toBe(8);
    expect(pool.calls.map((call) => call.params)).toEqual([
      [getTierConfig("free").monthlyTokenBudget, "free", 50_000],
      [getTierConfig("pro").monthlyTokenBudget, "pro", 500_000],
      [getTierConfig("pro_plus").monthlyTokenBudget, "pro_plus", 2_000_000],
      [getTierConfig("enterprise").monthlyTokenBudget, "enterprise", 10_000_000],
    ]);
    for (const { sql } of pool.calls) {
      // Only rows on that tier that still hold the old number.
      expect(sql).toMatch(/WHERE subscription_tier::text = \$2 AND monthly_token_budget = \$3$/);
    }
  });

  // fails_when=a self-hosted install, which meters and never enforces, has its rows rewritten at boot
  it("leaves a self-hosted install alone", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    const pool = recordingPool();
    expect(await alignStoredTokenBudgets(pool)).toBe(0);
    expect(pool.calls).toEqual([]);
  });
});
