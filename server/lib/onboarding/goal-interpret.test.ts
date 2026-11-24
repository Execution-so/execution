import { describe, it, expect } from "vitest";
import { parseGoals, parseGoalIntents, normalizeMetricKey, type ParsedGoal } from "./goal-interpret";

describe("parseGoals", () => {
  it("extracts an absolute target + matches a connected metric via synonyms", () => {
    const goals = parseGoals(["grow ARR to $1M", "reduce churn"], ["mrr"]);
    expect(goals).toContainEqual<ParsedGoal>({
      raw: "grow ARR to $1M",
      targetValue: 1_000_000,
      unit: "usd",
      direction: "increase",
      matchedMetric: "mrr",
    });
  });

  it("fails closed: a goal with no parseable target or no matched metric yields no ParsedGoal", () => {
    expect(parseGoals(["be the best"], ["mrr"])).toEqual([]);
    expect(parseGoals(["hit 10k users"], [])).toEqual([]); // no connected metric
  });

  it("matches a users goal to wau when wau is connected, count unit", () => {
    const goals = parseGoals(["hit 10k users"], ["wau"]);
    expect(goals).toContainEqual<ParsedGoal>({
      raw: "hit 10k users",
      targetValue: 10_000,
      unit: "count",
      direction: "increase",
      matchedMetric: "wau",
    });
  });

  it("reduce/cut verbs → direction decrease", () => {
    const goals = parseGoals(["cut MRR churn to $5,000"], ["mrr"]);
    expect(goals[0]?.direction).toBe("decrease");
  });

  it("relative targets like 2x do NOT produce a ParsedGoal", () => {
    expect(parseGoals(["grow 2x"], ["mrr"])).toEqual([]);
  });

  it("percent targets are parsed with unit percent", () => {
    const goals = parseGoals(["increase ARR by 40%"], ["mrr"]);
    expect(goals[0]?.unit).toBe("percent");
    expect(goals[0]?.targetValue).toBe(40);
  });

  it("bare integer targets are parsed with unit count", () => {
    const goals = parseGoals(["reach 1000 signups"], ["wau"]);
    expect(goals[0]?.targetValue).toBe(1000);
    expect(goals[0]?.unit).toBe("count");
  });

  it("comma-formatted USD targets parse correctly", () => {
    const goals = parseGoals(["cut MRR churn to $5,000"], ["mrr"]);
    expect(goals[0]?.targetValue).toBe(5000);
    expect(goals[0]?.unit).toBe("usd");
  });

  it("billion suffix b parses correctly", () => {
    const goals = parseGoals(["grow revenue to $1B"], ["mrr"]);
    expect(goals[0]?.targetValue).toBe(1_000_000_000);
  });

  it("empty goals array returns empty array", () => {
    expect(parseGoals([], ["mrr"])).toEqual([]);
  });

  // C1: decimal USD suffix
  it("parses a decimal USD suffix correctly ($1.5M)", () => {
    const g = parseGoals(["grow revenue to $1.5M"], ["mrr"]);
    expect(g[0]?.targetValue).toBe(1_500_000);
    expect(g[0]?.unit).toBe("usd");
  });

  // C2: decimal count suffix
  it("parses a decimal count suffix correctly (3.5M)", () => {
    const g = parseGoals(["reach 3.5M users"], ["wau"]);
    expect(g[0]?.targetValue).toBe(3_500_000);
    expect(g[0]?.unit).toBe("count");
  });

  // M1: $10k with mrr metric
  it("parses $10k revenue with a connected mrr metric", () => {
    const g = parseGoals(["grow revenue to $10k"], ["mrr"]);
    expect(g[0]).toMatchObject({ targetValue: 10_000, unit: "usd", matchedMetric: "mrr" });
  });

  // I2: relative+absolute combo is dropped (conservative)
  it("drops a goal that mixes 2x relative and absolute target", () => {
    expect(parseGoals(["grow revenue 2x to $1M"], ["mrr"])).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // Key-space unification regression tests (Task 9)
  // These cases returned [] before the fix (old matchMetric used 2-key SYNONYM_MAP
  // that could not emit mau/dau/churn/ltv regardless of connectedMetrics).
  // ---------------------------------------------------------------------------

  it("KEY-SPACE UNIFICATION: parseGoals emits a mau goal when mau is a connected metric", () => {
    // Previously returned [] — old SYNONYM_MAP mapped /users|active/ → "wau" only,
    // so "mau" was never in connectedMetrics lookup and the goal was dropped.
    const goals = parseGoals(["Grow MAU to 10000"], ["mau"]);
    expect(goals).toContainEqual<ParsedGoal>({
      raw: "Grow MAU to 10000",
      targetValue: 10_000,
      unit: "count",
      direction: "increase",
      matchedMetric: "mau",
    });
  });

  it("KEY-SPACE UNIFICATION: parseGoals emits a dau goal when dau is a connected metric", () => {
    // Previously returned [] — "dau" was not a key the old 2-key SYNONYM_MAP could produce.
    const goals = parseGoals(["Grow DAU to 5000"], ["dau"]);
    expect(goals).toContainEqual<ParsedGoal>({
      raw: "Grow DAU to 5000",
      targetValue: 5_000,
      unit: "count",
      direction: "increase",
      matchedMetric: "dau",
    });
  });

  it("KEY-SPACE UNIFICATION: parseGoals emits a churn goal when churn is a connected metric", () => {
    // Previously, "churn" was matched to "mrr" by SYNONYM_MAP (revenue group).
    // After the fix it should produce matchedMetric:"churn" when "churn" is in connectedMetrics.
    const goals = parseGoals(["Reduce churn to 5%"], ["churn"]);
    expect(goals).toContainEqual<ParsedGoal>({
      raw: "Reduce churn to 5%",
      targetValue: 5,
      unit: "percent",
      direction: "decrease",
      matchedMetric: "churn",
    });
  });

  it("KEY-SPACE UNIFICATION: fail-closed — mau goal is dropped when mau is NOT in connectedMetrics", () => {
    // Presence filter still holds after the fix.
    expect(parseGoals(["Grow MAU to 10000"], ["wau"])).toEqual([]);
    expect(parseGoals(["Grow MAU to 10000"], [])).toEqual([]);
  });
});

describe("parseGoalIntents", () => {
  it("preserves existing wau/mrr keys (regression)", () => {
    const out = parseGoalIntents(["Triple weekly active users to 900", "Grow MRR to $50k"]);
    expect(out.find((i) => i.metricKey === "wau")).toBeTruthy();
    expect(out.find((i) => i.metricKey === "mrr")?.target).toEqual({ value: 50000, unit: "usd" });
  });

  it("produces a stable key for a metric outside the legacy buckets", () => {
    const [i] = parseGoalIntents(["Grow monthly active users to 10000"]);
    expect(i.metricKey).toBe("mau");
    expect(i.target).toEqual({ value: 10000, unit: "count" });
    expect(i.direction).toBe("increase");
  });

  it("captures decrease direction", () => {
    const [i] = parseGoalIntents(["Cut churn to 3%"]);
    expect(i.direction).toBe("decrease");
    expect(i.target).toEqual({ value: 3, unit: "percent" });
  });

  it("does not depend on connected metrics (no second arg)", () => {
    expect(parseGoalIntents(["Increase LTV"]).length).toBe(1);
  });
});

describe("normalizeMetricKey wau/mau ordering (reorder-landmine regression)", () => {
  it("would resolve a monthly-active phrase to wau if wau's entry were checked before mau's", () => {
    // KEY_SYNONYMS relies on dau/mau being checked before wau: wau's own "users"
    // catch-all (kept for bare phrasing like "hit 10k users", Task 9) also matches
    // "monthly active users". Simulate the two entries in the risky order to prove
    // the failure mode is real (red), then in the shipped order to prove today's
    // ordering is what actually protects it (green) alongside the real function.
    const mau: [RegExp, string] = [/\b(mau|monthly active)\b/i, "mau"];
    const wau: [RegExp, string] = [/\b(wau|weekly active|users|signups|sign-ups|retention)\b/i, "wau"];
    const resolve = (entries: Array<[RegExp, string]>, phrase: string) =>
      entries.find(([re]) => re.test(phrase))?.[1];
    const phrase = "Grow monthly active users to 10000";

    expect(resolve([wau, mau], phrase)).toBe("wau"); // red: wrong order lets wau steal the match
    expect(resolve([mau, wau], phrase)).toBe("mau"); // green: shipped order resolves correctly

    expect(normalizeMetricKey(phrase)).toBe("mau"); // the real function, shipped order
  });
});
