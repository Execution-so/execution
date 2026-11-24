import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../storage", () => ({ updateWorkspace: vi.fn().mockResolvedValue({}) }));
import { updateWorkspace } from "../../storage";
import { planWindowMonths } from "@shared/onboarding";
import { normalizeCheckinCadence, seedCheckinCadence, planningHorizon, planWindowEnd } from "./onboarding-cadence";

describe("normalizeCheckinCadence", () => {
  it("reads the check-in clause, not the planning clause, in mixed text", () => {
    expect(normalizeCheckinCadence("we plan monthly and check in weekly")).toBe("weekly");
    expect(normalizeCheckinCadence("quarterly OKRs with bi-weekly check-ins")).toBe("biweekly");
  });
  it("handles plain answers", () => {
    expect(normalizeCheckinCadence("weekly")).toBe("weekly");
    expect(normalizeCheckinCadence("monthly check-ins")).toBe("monthly");
    expect(normalizeCheckinCadence("every two weeks")).toBe("biweekly");
  });
  it("returns null for unknown/empty (no cadence term)", () => {
    expect(normalizeCheckinCadence(null)).toBeNull();
    expect(normalizeCheckinCadence("quarterly")).toBeNull();
    expect(normalizeCheckinCadence("whenever we feel like it")).toBeNull();
  });
});

// protects=someone who plans by the quarter gets a quarter, and nobody gets one by accident.
// fails_when=a review or check-in term is read as the planning term, or an unclear answer stops
// being a year.
describe("planningHorizon", () => {
  it.each([
    ["quarterly", "quarter"],
    ["Quarterly OKRs with weekly check-ins", "quarter"],
    ["quarterly OKRs with bi-weekly check-ins", "quarter"],
    ["we set goals every 3 months", "quarter"],
    ["90-day plans", "quarter"],
    // Both terms in one sentence: the one beside the plan, OKR or goal marker wins.
    ["we plan annually and review quarterly", "year"],
    ["annual plan, quarterly reviews", "year"],
    ["yearly OKRs, and we check in quarterly", "year"],
    ["quarterly OKRs inside a 3-year vision", "quarter"],
    // Unsure is a year: no term, both terms with no marker, or a tie.
    ["annual", "year"],
    ["monthly check-ins", "year"],
    ["whenever we feel like it", "year"],
    ["annual with quarterly reviews", "year"],
    ["annual goals, quarterly OKRs", "year"],
    ["", "year"],
    [null, "year"],
  ])("%j is a %s", (answer, horizon) => {
    expect(planningHorizon(answer)).toBe(horizon);
  });
});

describe("planWindowEnd", () => {
  it("a year ends 365 days on", () => {
    const start = new Date("2026-11-12T09:30:00Z");
    const end = planWindowEnd(start, "year");
    expect(end.getTime() - start.getTime()).toBe(365 * 24 * 60 * 60 * 1000);
    expect(planWindowMonths(start, end)).toBe(12);
  });

  // fails_when=the end comes from a bare setMonth: 30 November would end on 2 March.
  it.each([
    ["2026-11-12T09:30:00Z", "2027-02-12T09:30:00.000Z"],
    ["2026-11-30T09:30:00Z", "2027-02-28T09:30:00.000Z"],
    ["2027-11-30T09:30:00Z", "2028-02-29T09:30:00.000Z"],
    ["2027-01-31T23:30:00Z", "2027-04-30T23:30:00.000Z"],
    ["2026-12-31T00:00:00Z", "2027-03-31T00:00:00.000Z"],
  ])("a quarter from %s ends %s: the same day three months on, or that month's last day", (start, end) => {
    const from = new Date(start);
    const to = planWindowEnd(from, "quarter");
    expect(to.toISOString()).toBe(end);
    expect(from.toISOString()).toBe(new Date(start).toISOString());
    expect(planWindowMonths(from, to)).toBe(3);
  });
});

describe("seedCheckinCadence", () => {
  beforeEach(() => vi.clearAllMocks());
  it("writes the column when a real cadence was answered", async () => {
    await seedCheckinCadence("ws-1", "bi-weekly check-ins");
    expect(updateWorkspace).toHaveBeenCalledWith("ws-1", { defaultCheckinCadence: "biweekly" });
  });
  it("does NOT write when cadence is unknown/null (no clobber)", async () => {
    await seedCheckinCadence("ws-1", null);
    await seedCheckinCadence("ws-1", "quarterly");
    expect(updateWorkspace).not.toHaveBeenCalled();
  });
  it("swallows a write failure (never throws)", async () => {
    (updateWorkspace as any).mockRejectedValueOnce(new Error("db down"));
    await expect(seedCheckinCadence("ws-1", "weekly")).resolves.toBeUndefined();
  });
});
