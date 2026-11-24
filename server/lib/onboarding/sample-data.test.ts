import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createKRCheckin: vi.fn(),
  updateInitiativeInWorkspace: vi.fn(),
  persistOnboardingStrategy: vi.fn(),
  commitOnboardingDraft: vi.fn(),
}));

vi.mock("../../storage", async (original) => ({
  ...(await original<typeof import("../../storage")>()),
  createKRCheckin: mocks.createKRCheckin,
}));
vi.mock("../../storage-scoped", () => ({ updateInitiativeInWorkspace: mocks.updateInitiativeInWorkspace }));
vi.mock("./persist-strategy", () => ({ persistOnboardingStrategy: mocks.persistOnboardingStrategy }));
vi.mock("./commit-draft", () => ({ commitOnboardingDraft: mocks.commitOnboardingDraft }));

import { computeAutoStatus } from "../../storage";
import { createSampleData, SAMPLE, SAMPLE_PLAN_NAME } from "./sample-data";

const NOON = new Date("2026-11-10T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.clearAllMocks();
  // Echo the payload back with ids, the way the real function reports what it wrote.
  mocks.persistOnboardingStrategy.mockImplementation(async ({ data }: any) => ({
    plan: { id: "plan-1", name: "12-Month Strategy" },
    draftSummary: {
      objectives: data.objectives.map((o: any, i: number) => ({
        keyResults: o.keyResults.map((_: unknown, j: number) => ({ id: `kr-${i}-${j}` })),
      })),
      initiatives: data.initiatives.map((init: any, k: number) => ({ id: `init-${k}`, title: init.title })),
    },
  }));
});
afterEach(() => vi.useRealTimers());

const run = () => createSampleData({ workspaceId: "ws-1", userId: "user-1", workspaceRole: "owner" });

describe("createSampleData", () => {
  it("writes the plan through the onboarding path, half way through its period", async () => {
    await run();
    const args = mocks.persistOnboardingStrategy.mock.calls[0][0];
    expect(args).toMatchObject({ workspaceId: "ws-1", userId: "user-1", workspaceRole: "owner" });
    expect(args.data.objectives).toHaveLength(3);
    expect(args.data.objectives.flatMap((o: any) => o.keyResults)).toHaveLength(9);
    expect(args.data.initiatives).toHaveLength(7);
    expect(NOON.getTime() - args.planStart.getTime()).toBe(args.planEnd.getTime() - NOON.getTime());
  });

  it("links every initiative to an objective that exists, or it would be saved with no key result", async () => {
    await run();
    const { objectives, initiatives } = mocks.persistOnboardingStrategy.mock.calls[0][0].data;
    const titles = objectives.map((o: any) => o.title);
    for (const init of initiatives) expect(titles).toContain(init.linkedObjective);
  });

  it("checks in every key result that has a value, starting from its baseline", async () => {
    await run();
    const withValue = SAMPLE.objectives.flatMap((o) => o.keyResults).filter((kr) => kr.now !== undefined);
    expect(mocks.createKRCheckin).toHaveBeenCalledTimes(withValue.length);
    expect(mocks.createKRCheckin).toHaveBeenCalledWith(
      expect.objectContaining({ keyResultId: "kr-0-0", userId: "user-1", previousValue: "9", newValue: "5" }),
    );
    // The last key result of the last objective has no value: it stays without a check-in.
    expect(mocks.createKRCheckin).not.toHaveBeenCalledWith(expect.objectContaining({ keyResultId: "kr-2-2" }));
  });

  it("shows on track, at risk and behind, whatever the time of day", async () => {
    await run();
    const { planStart, planEnd } = mocks.persistOnboardingStrategy.mock.calls[0][0];
    // The plan stores dates only, exactly as persistOnboardingStrategy writes them.
    const [start, end] = [planStart, planEnd].map((d: Date) => d.toISOString().split("T")[0]);
    const statusAt = (kr: (typeof SAMPLE.objectives)[0]["keyResults"][0], at: string) =>
      computeAutoStatus(kr.baseline, kr.target, kr.now!, start, end, new Date(at));
    const seen = new Set<string>();
    for (const kr of SAMPLE.objectives.flatMap((o) => o.keyResults).filter((k) => k.now !== undefined)) {
      const morning = statusAt(kr, "2026-11-10T00:00:01Z");
      expect(statusAt(kr, "2026-11-10T23:59:59Z"), kr.title).toBe(morning);
      seen.add(morning);
    }
    expect(Array.from(seen).sort()).toEqual(["at_risk", "behind", "on_track"]);
  });

  it("moves initiatives off the default status, with a reason on the blocked one", async () => {
    await run();
    const moved = SAMPLE.initiatives.filter((i) => i.status !== "not_started");
    expect(mocks.updateInitiativeInWorkspace).toHaveBeenCalledTimes(moved.length);
    const blocked = SAMPLE.initiatives.findIndex((i) => i.status === "blocked");
    expect(mocks.updateInitiativeInWorkspace).toHaveBeenCalledWith(
      `init-${blocked}`,
      "ws-1",
      expect.objectContaining({ status: "blocked", blockerReason: expect.any(String) }),
    );
  });

  it("ends onboarding with the plan live under its sample name", async () => {
    await expect(run()).resolves.toEqual({ planId: "plan-1" });
    expect(mocks.commitOnboardingDraft).toHaveBeenCalledWith(
      "ws-1",
      "plan-1",
      expect.objectContaining({ name: SAMPLE_PLAN_NAME, description: expect.not.stringContaining("AI") }),
    );
  });
});
