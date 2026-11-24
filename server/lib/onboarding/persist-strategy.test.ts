import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../storage", () => ({
  getDefaultTeam: vi.fn(),
  getWorkspacePlans: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
  createPlan: vi.fn(),
  createObjective: vi.fn(),
  createKeyResult: vi.fn(),
  createInitiative: vi.fn(),
  linkInitiativeToKR: vi.fn(),
}));

vi.mock("../teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn(),
  TeamAccessError: class TeamAccessError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
      this.name = "TeamAccessError";
    }
  },
}));

import { persistOnboardingStrategy } from "./persist-strategy";
import * as storage from "../../storage";
import * as teamAccess from "../teams/team-access";

const validData = {
  objectives: [
    {
      title: "Reach $5M ARR",
      description: "Grow ARR",
      keyResults: [
        { title: "ARR EOY", baseline: "1500000", target: "5000000", unit: "$" },
      ],
    },
  ],
  initiatives: [
    {
      title: "Hire VP Sales",
      description: "GTM bottleneck",
      linkedObjective: "Reach $5M ARR",
      startDate: "2026-05-15",
      endDate: "2026-07-10",
    },
  ],
  focusArea: "Revenue Growth",
  insight: "Founder-led GTM caps at this stage.",
};

describe("persistOnboardingStrategy", () => {
  const ctx = {
    workspaceId: "ws-1",
    userId: "u-1",
    workspaceRole: "owner" as const,
    planStart: new Date("2026-05-10"),
    planEnd: new Date("2027-05-10"),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (storage.getDefaultTeam as any).mockResolvedValue({ id: "team-default" });
    (storage.getWorkspacePlans as any).mockResolvedValue([]);
    (teamAccess.resolveDefaultTeamId as any).mockResolvedValue("team-default");
    (storage.createPlan as any).mockResolvedValue({
      id: "plan-1",
      name: "12-Month Strategy",
      createdAt: new Date(),
    });
    (storage.createObjective as any).mockResolvedValue({ id: "obj-1" });
    (storage.createKeyResult as any).mockResolvedValue({ id: "kr-1" });
    (storage.createInitiative as any).mockResolvedValue({ id: "init-1" });
    (storage.linkInitiativeToKR as any).mockResolvedValue(undefined);
  });

  it("creates plan with status 'draft' (Phase 2 invariant)", async () => {
    await persistOnboardingStrategy({ ...ctx, data: validData });

    expect(storage.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        name: "12-Month Strategy",
        ownerId: "u-1",
        teamId: "team-default",
      }),
    );
    const callArgs = (storage.createPlan as any).mock.calls[0][0];
    expect(callArgs.status).toBeUndefined();
  });

  // protects=the saved plan covers the window the route drafted for, as date-only strings.
  // fails_when=the plan is saved with today's dates, or with a full timestamp.
  it("saves the plan over the window it was given, and reports the same window", async () => {
    const { draftSummary } = await persistOnboardingStrategy({ ...ctx, data: validData });

    const planArg = (storage.createPlan as any).mock.calls[0][0];
    expect(planArg.timePeriodStart).toBe("2026-05-10");
    expect(planArg.timePeriodEnd).toBe("2027-05-10");
    expect(draftSummary.timePeriodStart).toBe("2026-05-10");
    expect(draftSummary.timePeriodEnd).toBe("2027-05-10");
  });

  // protects=a plan is named for the window it covers. fails_when=a three month plan is saved,
  // and so shown everywhere, as "12-Month Strategy".
  it("names a three month plan for its window, not twelve months", async () => {
    await persistOnboardingStrategy({
      ...ctx,
      planStart: new Date("2026-11-30T10:00:00Z"),
      planEnd: new Date("2027-02-28T10:00:00Z"),
      data: validData,
    });

    const planArg = (storage.createPlan as any).mock.calls[0][0];
    expect(planArg.name).toBe("3-Month Strategy");
    expect(planArg.timePeriodStart).toBe("2026-11-30");
    expect(planArg.timePeriodEnd).toBe("2027-02-28");
  });

  // protects=each initiative keeps the dates the draft gave it. fails_when=every initiative is saved
  // with the same fallback dates (the first live walkthrough: all of them started "today").
  it("saves each initiative with its own dates, not one shared fallback", async () => {
    const piece = (title: string, startDate: string, endDate: string) => ({
      title,
      description: "",
      linkedObjective: "Reach $5M ARR",
      startDate,
      endDate,
    });
    const data = {
      ...validData,
      initiatives: [
        piece("Sprint piece", "2026-05-15", "2026-05-29"),
        piece("Quarter piece", "2026-06-01", "2026-08-31"),
        piece("Half-year piece", "2026-09-01", "2027-03-01"),
      ],
    };
    await persistOnboardingStrategy({ ...ctx, data });

    const saved = (storage.createInitiative as any).mock.calls.map((c: any[]) => c[0]);
    expect(saved.map((i: any) => [i.title, i.startDate, i.endDate])).toEqual([
      ["Sprint piece", "2026-05-15", "2026-05-29"],
      ["Quarter piece", "2026-06-01", "2026-08-31"],
      ["Half-year piece", "2026-09-01", "2027-03-01"],
    ]);
  });

  it("links initiatives to first KR of their linked objective", async () => {
    await persistOnboardingStrategy({ ...ctx, data: validData });

    expect(storage.linkInitiativeToKR).toHaveBeenCalledWith("init-1", "kr-1");
  });

  it("returns draft summary with objectives, KRs, and initiatives", async () => {
    const result = await persistOnboardingStrategy({ ...ctx, data: validData });

    expect(result.draftSummary.planId).toBe("plan-1");
    expect(result.draftSummary.objectives).toHaveLength(1);
    expect(result.draftSummary.objectives[0].keyResults).toHaveLength(1);
    expect(result.draftSummary.initiatives).toHaveLength(1);
    expect(result.draftSummary.focusArea).toBe("Revenue Growth");
  });

  it("deletes existing onboarding plans before creating new (refinement cleanup)", async () => {
    (storage.getWorkspacePlans as any).mockResolvedValue([
      { id: "old-plan-1", name: "12-Month Strategy" },
      { id: "old-plan-2", name: `${new Date().getFullYear()} Annual Strategy` },
      // An earlier draft of the other length: this run is a year, that one was a quarter.
      { id: "old-plan-3", name: "3-Month Strategy" },
      { id: "unrelated-plan", name: "Some Other Plan" },
    ]);
    await persistOnboardingStrategy({ ...ctx, data: validData });

    expect(storage.deleteOnboardingDraftPlan).toHaveBeenCalledWith("old-plan-1");
    expect(storage.deleteOnboardingDraftPlan).toHaveBeenCalledWith("old-plan-2");
    expect(storage.deleteOnboardingDraftPlan).toHaveBeenCalledWith("old-plan-3");
    expect(storage.deleteOnboardingDraftPlan).not.toHaveBeenCalledWith("unrelated-plan");
  });

  it("falls back to today/today+90 when initiative lacks per-item dates", async () => {
    const dataWithoutDates = {
      ...validData,
      initiatives: [{ ...validData.initiatives[0], startDate: undefined, endDate: undefined }],
    };
    const todayBefore = new Date().toISOString().split("T")[0];
    await persistOnboardingStrategy({ ...ctx, data: dataWithoutDates as any });

    const initCall = (storage.createInitiative as any).mock.calls[0][0];
    // Start = today (UTC), end = 90 days on. The day is read on both sides of
    // the call, so a run that crosses midnight UTC still passes.
    expect([todayBefore, new Date().toISOString().split("T")[0]]).toContain(initCall.startDate);
    const days = (Date.parse(initCall.endDate) - Date.parse(initCall.startDate)) / (24 * 60 * 60 * 1000);
    expect(days).toBe(90);
  });

  it("warns but does not throw when linkedObjective doesn't match (graceful degradation)", async () => {
    const orphanInit = {
      ...validData,
      initiatives: [{ ...validData.initiatives[0], linkedObjective: "Nonexistent Objective" }],
    };
    const result = await persistOnboardingStrategy({ ...ctx, data: orphanInit });

    expect(storage.linkInitiativeToKR).not.toHaveBeenCalled();
    expect(result.draftSummary.initiatives).toHaveLength(1);
  });

  it("throws human-readable error when TEAM_REQUIRED (multi-team non-admin)", async () => {
    const MockTeamAccessError = (teamAccess as any).TeamAccessError;
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValue(
      new MockTeamAccessError("TEAM_REQUIRED"),
    );
    await expect(
      persistOnboardingStrategy({ ...ctx, data: validData }),
    ).rejects.toThrow(/member of multiple teams/);
  });

  it("throws human-readable error when NO_COMPANY_TEAM (workspace missing default team)", async () => {
    const MockTeamAccessError = (teamAccess as any).TeamAccessError;
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValue(
      new MockTeamAccessError("NO_COMPANY_TEAM"),
    );
    await expect(
      persistOnboardingStrategy({ ...ctx, data: validData }),
    ).rejects.toThrow(/missing a default Company team/);
  });

  it("zero initiatives: skips team resolution entirely — no TEAM_REQUIRED for a multi-team company-scope user", async () => {
    const MockTeamAccessError = (teamAccess as any).TeamAccessError;
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValue(
      new MockTeamAccessError("TEAM_REQUIRED"),
    );

    const result = await persistOnboardingStrategy({
      ...ctx,
      data: { ...validData, initiatives: [] },
    });

    expect(teamAccess.resolveDefaultTeamId).not.toHaveBeenCalled();
    expect(storage.createInitiative).not.toHaveBeenCalled();
    expect(storage.linkInitiativeToKR).not.toHaveBeenCalled();
    expect(result.draftSummary.initiatives).toEqual([]);
    // objectives/KRs still persisted normally
    expect(result.draftSummary.objectives).toHaveLength(1);
  });

  it("missing initiatives key (legacy prompt path): also skips the guarded block", async () => {
    const MockTeamAccessError = (teamAccess as any).TeamAccessError;
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValue(
      new MockTeamAccessError("TEAM_REQUIRED"),
    );
    const { initiatives: _omit, ...dataWithoutKey } = validData;

    const result = await persistOnboardingStrategy({ ...ctx, data: dataWithoutKey as any });

    expect(teamAccess.resolveDefaultTeamId).not.toHaveBeenCalled();
    expect(result.draftSummary.initiatives).toEqual([]);
  });
});
