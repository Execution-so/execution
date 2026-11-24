import { describe, it, expect } from "vitest";
import type { MetricRead } from "@shared/onboarding-signals";
import { lockBaselines, userStatedNumbers } from "./baseline-lock";
import {
  getStrategyGenerationFallbackData,
  type ModelStrategyPayload,
} from "../pace/strategy-generation-runner";

const WAU: MetricRead = {
  tool: "posthog",
  metricKey: "wau",
  label: "Weekly active users",
  value: 31,
  unit: "count",
  origin: "deterministic",
  readAt: "2026-11-13T09:12:00.000Z",
};

type ModelKr = ModelStrategyPayload["objectives"][number]["keyResults"][number];
const draft = (...keyResults: ModelKr[]): ModelStrategyPayload => ({
  objectives: [{ title: "Grow", description: "", keyResults }],
  initiatives: [],
  focusArea: "Growth",
  insight: "",
});
const lockOne = (kr: ModelKr, opts: { reads?: MetricRead[]; userText?: string } = {}) =>
  lockBaselines(draft(kr), { reads: opts.reads ?? [], userText: opts.userText ?? "" }).objectives[0].keyResults[0];

describe("lockBaselines, rule 1: a read the Key Result names", () => {
  it("takes the read's value and attaches the read when the units fit", () => {
    for (const unit of ["users", "count"]) {
      const kr = lockOne({ title: "Triple weekly active users", target: "93", unit, readKey: "wau", baseline: "300" }, { reads: [WAU] });
      expect(kr).toEqual({ title: "Triple weekly active users", target: "93", unit, baseline: "31", read: WAU });
    }
  });

  it("refuses a read whose unit does not fit the Key Result: no baseline", () => {
    const kr = lockOne({ title: "Conversion", target: "40", unit: "%", readKey: "wau" }, { reads: [WAU] });
    expect(kr.baseline).toBeNull();
    expect(kr).not.toHaveProperty("read");
  });

  it("an unknown readKey gives no baseline", () => {
    expect(lockOne({ title: "WAU", target: "93", unit: "users", readKey: "mau" }, { reads: [WAU] }).baseline).toBeNull();
  });
});

describe("lockBaselines, rule 2: a number the user stated", () => {
  it("keeps a baseline the user wrote", () => {
    const kr = lockOne({ title: "Paying teams", target: "120", unit: "count", baseline: "40" }, { userText: "We have 40 paying teams" });
    expect(kr.baseline).toBe("40");
  });

  it('reads "12k" as 12000', () => {
    const kr = lockOne({ title: "Signups", target: "36000", unit: "count", baseline: "12000" }, { userText: "about 12k signups a month" });
    expect(kr.baseline).toBe("12000");
  });

  it("drops a baseline nobody stated (the dogfood case: 300 made up for triple weekly active users)", () => {
    const kr = lockOne({ title: "Triple weekly active users", target: "900", unit: "users", baseline: "300" }, { userText: "Triple our weekly active users" });
    expect(kr.baseline).toBeNull();
  });

  it("only the user's text counts: a number that is only in Pace's turns is not in userText, so it is dropped", () => {
    // The route passes the user's rows only; Pace's "say 300 users" never reaches userText.
    const kr = lockOne({ title: "WAU", target: "900", unit: "users", baseline: "300" }, { userText: "Sounds good" });
    expect(kr.baseline).toBeNull();
  });
});

describe("lockBaselines, rule 3: otherwise null", () => {
  it("a Key Result with no baseline and no read stays without one", () => {
    expect(lockOne({ title: "NPS", target: "50", unit: "points" }, { userText: "we want an NPS of 50" }).baseline).toBeNull();
  });

  it("the fallback draft locks to all null", () => {
    const locked = lockBaselines(getStrategyGenerationFallbackData(), { reads: [WAU], userText: "We have 80 customers and 4 hires" });
    const baselines = locked.objectives.flatMap((o) => o.keyResults.map((kr) => kr.baseline));
    expect(baselines.length).toBeGreaterThan(0);
    expect(baselines.every((b) => b === null)).toBe(true);
  });
});

describe("userStatedNumbers", () => {
  it("reads digits, thousands separators, decimals and a k/m/b suffix", () => {
    expect(userStatedNumbers("12k users, 1,500 teams, 2.5% churn, 1.1k, 3M ARR, 40kg")).toEqual([12000, 1500, 2.5, 1100, 3000000, 40]);
  });

  it("a spelled-out number is not read", () => {
    expect(userStatedNumbers("three hundred users")).toEqual([]);
  });
});
