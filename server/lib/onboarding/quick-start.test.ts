import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  persistOnboardingStrategy: vi.fn(),
  commitOnboardingDraft: vi.fn(),
}));

vi.mock("./persist-strategy", () => ({ persistOnboardingStrategy: mocks.persistOnboardingStrategy }));
vi.mock("./commit-draft", () => ({ commitOnboardingDraft: mocks.commitOnboardingDraft }));

import { createQuickStartPlan, QUICK_START_PLAN_NAME } from "./quick-start";

const NOON = new Date("2026-11-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.clearAllMocks();
  mocks.persistOnboardingStrategy.mockResolvedValue({ plan: { id: "plan-1" } });
});
afterEach(() => vi.useRealTimers());

const run = (keyResults: Parameters<typeof createQuickStartPlan>[0]["keyResults"]) =>
  createQuickStartPlan({ workspaceId: "ws-1", userId: "user-1", workspaceRole: "owner", keyResults });

const written = () => mocks.persistOnboardingStrategy.mock.calls[0][0];

describe("createQuickStartPlan", () => {
  it("hangs every Key Result off one objective, with no initiatives", async () => {
    await run([{ title: "Weekly active teams", from: 40, to: 120, unit: "teams" }, { title: "Ship the importer" }]);
    const { data, ...who } = written();
    expect(who).toMatchObject({ workspaceId: "ws-1", userId: "user-1", workspaceRole: "owner" });
    expect(data.objectives).toHaveLength(1);
    expect(data.objectives[0].title).toBe(QUICK_START_PLAN_NAME);
    expect(data.objectives[0].keyResults.map((kr: { title: string }) => kr.title)).toEqual([
      "Weekly active teams",
      "Ship the importer",
    ]);
    expect(data.initiatives).toEqual([]);
  });

  it("starts the plan today and ends it 90 days on, so a new Key Result does not open as behind", async () => {
    await run([{ title: "Ship the importer" }]);
    const { planStart, planEnd } = written();
    expect(planStart.getTime()).toBe(NOON.getTime());
    expect(planEnd.getTime() - planStart.getTime()).toBe(90 * DAY);
  });

  it("tracks a Key Result with no numbers from 0 to 100 percent, and drops a unit that came with it", async () => {
    await run([{ title: "Ship the importer", unit: "tickets" }]);
    expect(written().data.objectives[0].keyResults[0]).toEqual({
      title: "Ship the importer",
      baseline: "0",
      target: "100",
      unit: "%",
    });
  });

  // protects=a blank From is no baseline yet, never a 0 nobody measured. fails_when=it is saved as 0.
  it("saves no baseline when only the end is given, so the first check-in sets it", async () => {
    await run([{ title: "Paying customers", to: 25 }]);
    expect(written().data.objectives[0].keyResults[0]).toEqual({
      title: "Paying customers",
      baseline: null,
      target: "25.00",
      unit: "",
    });
  });

  it("keeps a From of 0 the user typed", async () => {
    await run([{ title: "Paying customers", from: 0, to: 25 }]);
    expect(written().data.objectives[0].keyResults[0].baseline).toBe("0.00");
  });

  // persistOnboardingStrategy keeps digits, dots and minus signs only, so
  // "1e-7" would be stored as "1-7". Every number has to reach it as plain digits.
  it("writes every number as plain digits, never with an exponent", async () => {
    await run([{ title: "Error rate", from: 1e-7, to: 1e15 }, { title: "Churn", from: -2.5, to: 0.125 }]);
    const [tiny, negative] = written().data.objectives[0].keyResults;
    for (const value of [tiny.baseline, tiny.target, negative.baseline, negative.target]) {
      expect(value).toMatch(/^-?\d+\.\d{2}$/);
    }
    expect(tiny).toMatchObject({ baseline: "0.00", target: "1000000000000000.00" });
    expect(negative).toMatchObject({ baseline: "-2.50", target: "0.13" });
  });

  it("makes the draft a live measures only plan and reports its id", async () => {
    const result = await run([{ title: "Ship the importer" }]);
    expect(mocks.commitOnboardingDraft).toHaveBeenCalledWith("ws-1", "plan-1", {
      name: QUICK_START_PLAN_NAME,
      description: "",
      measuresOnly: true,
    });
    expect(result).toEqual({ planId: "plan-1" });
  });

  it("leaves the draft uncommitted when it could not be written", async () => {
    mocks.persistOnboardingStrategy.mockRejectedValue(new Error("boom"));
    await expect(run([{ title: "Ship the importer" }])).rejects.toThrow("boom");
    expect(mocks.commitOnboardingDraft).not.toHaveBeenCalled();
  });
});
