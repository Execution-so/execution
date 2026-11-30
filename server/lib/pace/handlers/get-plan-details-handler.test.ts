import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  getPlan: vi.fn(),
  getPlanObjectives: vi.fn(),
  getObjectiveKeyResults: vi.fn(),
  getInitiativeCountsByPlan: vi.fn(),
  getTeam: vi.fn(),
}));

import { getPlanDetails } from "./get-plan-details-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("getPlanDetails", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns full plan structure with objectives + KRs", async () => {
    (storage.getPlan as any).mockResolvedValue({
      id: "p_1", name: "Q3 Plans", description: "Quarterly", status: "active",
      timePeriodStart: "2026-07-01", timePeriodEnd: "2026-09-30", teamId: "t_1",
      parentPlanId: null, workspaceId: "ws_1",
    });
    (storage.getTeam as any).mockResolvedValue({ id: "t_1", name: "Engineering" });
    (storage.getPlanObjectives as any).mockResolvedValue([
      { id: "o_1", title: "Ship platform", description: "v1" },
    ]);
    (storage.getObjectiveKeyResults as any).mockResolvedValue([
      { id: "k_1", title: "Activation", status: "on_track", currentValue: 50, baseline: 0, target: 100, unit: "%" },
    ]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValue([
      { planId: "p_1", count: 3 },
      { planId: "p_OTHER", count: 7 },
    ]);

    const result = await getPlanDetails({ planId: "p_1" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.id).toBe("p_1");
    expect(result.data.objectives).toHaveLength(1);
    expect(result.data.objectives[0].keyResults).toHaveLength(1);
    expect(result.data.initiativeCount).toBe(3);
    expect(result.data.teamName).toBe("Engineering");
    expect(storage.getInitiativeCountsByPlan).toHaveBeenCalledWith("ws_1");
  });

  it("returns not_found when plan doesn't exist", async () => {
    (storage.getPlan as any).mockResolvedValue(undefined);
    const result = await getPlanDetails({ planId: "missing" }, baseCtx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });

  it("returns not_found when plan belongs to another workspace", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_x", name: "Other", workspaceId: "ws_OTHER" });
    const result = await getPlanDetails({ planId: "p_x" }, baseCtx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });

  it("handles plan with zero objectives gracefully (the 2026-05-03 case)", async () => {
    (storage.getPlan as any).mockResolvedValue({
      id: "p_draft", name: "Q4 Draft", description: null, status: "draft",
      timePeriodStart: "2026-10-01", timePeriodEnd: "2026-12-31", teamId: null,
      parentPlanId: null, workspaceId: "ws_1",
    });
    (storage.getPlanObjectives as any).mockResolvedValue([]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValue([]);
    const result = await getPlanDetails({ planId: "p_draft" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.objectives).toEqual([]);
    expect(result.data.status).toBe("draft");
    expect(result.data.initiativeCount).toBe(0);
  });

  it("returns each KR's live status from the plan period, not the stored one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
    try {
      (storage.getPlan as any).mockResolvedValue({
        id: "p_1", name: "2026", description: null, status: "active",
        timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31", teamId: null,
        parentPlanId: null, workspaceId: "ws_1",
      });
      (storage.getPlanObjectives as any).mockResolvedValue([{ id: "o_1", title: "Grow", description: null }]);
      (storage.getObjectiveKeyResults as any).mockResolvedValue([
        { id: "k_1", title: "Audience growth", status: "on_track", currentValue: "67", baseline: "0", target: "100", unit: "%" },
      ]);
      (storage.getInitiativeCountsByPlan as any).mockResolvedValue([]);

      const result = await getPlanDetails({ planId: "p_1" }, baseCtx as any);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.objectives[0].keyResults[0].status).toBe("at_risk");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps no baseline yet as null, never 0", async () => {
    (storage.getPlan as any).mockResolvedValue({
      id: "p_1", name: "2026", description: null, status: "active",
      timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31", teamId: null,
      parentPlanId: null, workspaceId: "ws_1",
    });
    (storage.getPlanObjectives as any).mockResolvedValue([{ id: "o_1", title: "Grow", description: null }]);
    (storage.getObjectiveKeyResults as any).mockResolvedValue([
      { id: "k_1", title: "ARR", status: "not_started", currentValue: null, baseline: null, target: "1000000", unit: "$" },
    ]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValue([]);
    const result = await getPlanDetails({ planId: "p_1" }, baseCtx as any);
    if (result.status !== "ok") throw new Error(result.status);
    const kr = result.data.objectives[0].keyResults[0];
    expect(kr.baseline).toBeNull();
    expect(kr.currentValue).toBeNull();
    expect(kr.target).toBe(1000000);
  });
});
