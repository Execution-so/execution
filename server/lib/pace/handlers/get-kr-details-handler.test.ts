import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  getPlan: vi.fn(),
  getUser: vi.fn(),
  getKRCheckins: vi.fn(),
  getSignalKrLinks: vi.fn(async () => []),
}));
// Paid (behind the edition-apps seam); a mock of a missing path is harmless in the public copy.
const sourceConflict = vi.hoisted(() => ({ loadKrSourceConflicts: vi.fn(async () => new Map()) }));
vi.mock("../../signals/source-conflict", () => sourceConflict);
// The paid seam reads a source conflict only for a tier with the signals fabric; this workspace has it.
vi.mock("../../billing/tier-guard", () => ({ workspaceHasFeature: async () => true }));
vi.mock("../../../storage-scoped", () => ({
  findKeyResultsByTitleInWorkspace: vi.fn(),
  getKeyResultInWorkspace: vi.fn(),
  getObjectiveInWorkspace: vi.fn(),
  getKrRelationshipsInWorkspace: vi.fn(),
  getInitiativesForKeyResultInWorkspace: vi.fn(),
}));

import { getKrDetails } from "./get-kr-details-handler";
import * as storage from "../../../storage";
import * as storageScoped from "../../../storage-scoped";
import { isCloud } from "../../../test-support/edition";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("getKrDetails", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns full KR detail with last 5 check-ins, initiatives, relationships", async () => {
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({
      id: "k_1", title: "Increase NPS to 60", description: null,
      status: "on_track", currentValue: 45, baseline: 30, target: 60,
      unit: "score", measurementFrequency: "weekly", ownerId: "u_owner",
      objectiveId: "o_1",
    });
    (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", title: "Customer love", planId: "p_1" });
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storage.getUser as any).mockResolvedValue({ id: "u_owner", fullName: "Dana" });
    (storage.getKRCheckins as any).mockResolvedValue([
      { id: "c1", newValue: 45, comment: null, createdAt: "2026-05-15T00:00:00Z", userId: "u_1", userFullName: "Alice" },
      { id: "c2", newValue: 44, comment: "weekly", createdAt: "2026-05-08T00:00:00Z", userId: "u_1", userFullName: "Alice" },
      { id: "c3", newValue: 43, comment: null, createdAt: "2026-05-01T00:00:00Z", userId: "u_1", userFullName: "Alice" },
      { id: "c4", newValue: 42, comment: null, createdAt: "2026-04-24T00:00:00Z", userId: "u_1", userFullName: "Alice" },
      { id: "c5", newValue: 41, comment: null, createdAt: "2026-04-17T00:00:00Z", userId: "u_1", userFullName: "Alice" },
      { id: "c6", newValue: 40, comment: null, createdAt: "2026-04-10T00:00:00Z", userId: "u_1", userFullName: "Alice" },
    ]);
    (storageScoped.getInitiativesForKeyResultInWorkspace as any).mockResolvedValue([
      { id: "i_1", title: "Rev NPS tooling", status: "in_progress" },
    ]);
    (storageScoped.getKrRelationshipsInWorkspace as any).mockResolvedValue([
      { id: "r_1", krId: "k_1", relatedKrId: "k_parent", relationshipType: "parent" },
    ]);

    const result = await getKrDetails({ keyResultId: "k_1" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.ownerName).toBe("Dana");
    expect(result.data.objective.planName).toBe("Q3");
    expect(result.data.recentCheckins).toHaveLength(5);
    expect(result.data.linkedInitiatives).toHaveLength(1);
    expect(result.data.relationships).toHaveLength(1);
    expect(result.data.relationships[0].kind).toBe("parent");
    // Both readers are asked within the caller's workspace.
    expect(storage.getKRCheckins).toHaveBeenCalledWith("k_1", "ws_1");
    expect(storageScoped.getInitiativesForKeyResultInWorkspace).toHaveBeenCalledWith("k_1", "ws_1", 100);
    expect(storageScoped.getKeyResultInWorkspace).toHaveBeenCalledWith("k_1", "ws_1");
    expect(storageScoped.getObjectiveInWorkspace).toHaveBeenCalledWith("o_1", "ws_1");
    expect(storageScoped.getKrRelationshipsInWorkspace).toHaveBeenCalledWith("k_1", "ws_1");
  });

  it("returns not_found on cross-workspace KR (scoped reader returns undefined, zero-leakage)", async () => {
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue(undefined);
    const result = await getKrDetails({ keyResultId: "k_x" }, baseCtx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });

  it("returns not_found when KR doesn't exist", async () => {
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue(undefined);
    const result = await getKrDetails({ keyResultId: "missing" }, baseCtx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });

  it("returns ok with empty arrays for fresh KR with no check-ins or initiatives", async () => {
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({
      id: "k_fresh", title: "Fresh KR", status: "not_started",
      currentValue: 0, baseline: 0, target: 100, unit: "%",
      objectiveId: "o_1", ownerId: null,
    });
    (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", title: "Obj", planId: "p_1" });
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storage.getKRCheckins as any).mockResolvedValue([]);
    (storageScoped.getInitiativesForKeyResultInWorkspace as any).mockResolvedValue([]);
    (storageScoped.getKrRelationshipsInWorkspace as any).mockResolvedValue([]);
    const result = await getKrDetails({ keyResultId: "k_fresh" }, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.recentCheckins).toEqual([]);
    expect(result.data.ownerName).toBeNull();
  });

  it("keeps no baseline yet as null, never 0 (Pace said 'baseline 0' for an onboarding draft)", async () => {
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({
      id: "k_nb", title: "ARR", status: "not_started",
      currentValue: null, baseline: null, target: "1000000", unit: "$",
      objectiveId: "o_1", ownerId: null,
    });
    (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", title: "Obj", planId: "p_1" });
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storage.getKRCheckins as any).mockResolvedValue([]);
    (storageScoped.getInitiativesForKeyResultInWorkspace as any).mockResolvedValue([]);
    (storageScoped.getKrRelationshipsInWorkspace as any).mockResolvedValue([]);
    const result = await getKrDetails({ keyResultId: "k_nb" }, baseCtx as any);
    if (result.status !== "ok") throw new Error(result.status);
    expect(result.data.baseline).toBeNull();
    expect(result.data.currentValue).toBeNull();
    expect(result.data.target).toBe(1000000);
  });

  // F2 / P8 (2026-10-14): Pace sees when two linked sources disagree on this KR.
  describe.runIf(isCloud)("sourceConflict", () => {
    const CONFLICT = {
      sources: [
        { source: "linear", label: "Linear issues (not archived)", value: 52, observedAt: new Date("2026-10-14T00:00:00Z") },
        { source: "github", label: "PRs merged (last 7 days)", value: 40, observedAt: new Date("2026-10-14T00:00:00Z") },
      ],
    };
    const LINKS = [{ id: "l1", keyResultId: "k_fresh" }, { id: "l2", keyResultId: "k_fresh" }];
    beforeEach(() => {
      (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({ id: "k_fresh", title: "KR", status: "on_track", currentValue: 5, baseline: 0, target: 100, unit: "count", objectiveId: "o_1", ownerId: null });
      (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", title: "Obj", planId: "p_1" });
      (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
      (storage.getKRCheckins as any).mockResolvedValue([]);
      (storageScoped.getInitiativesForKeyResultInWorkspace as any).mockResolvedValue([]);
      (storageScoped.getKrRelationshipsInWorkspace as any).mockResolvedValue([]);
      (sourceConflict.loadKrSourceConflicts as any).mockResolvedValue(new Map());
    });

    it("is present with both sources when the KR's linked sources disagree", async () => {
      (storage.getSignalKrLinks as any).mockResolvedValue(LINKS);
      (sourceConflict.loadKrSourceConflicts as any).mockResolvedValue(new Map([["k_fresh", CONFLICT]]));
      const result = await getKrDetails({ keyResultId: "k_fresh" }, baseCtx as any);
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.data.sourceConflict).toEqual(CONFLICT);
      // One KR's links only, never the whole workspace.
      expect(storage.getSignalKrLinks).toHaveBeenCalledWith("ws_1", { keyResultId: "k_fresh", status: "confirmed", linkType: "feeds_value" });
      expect(sourceConflict.loadKrSourceConflicts).toHaveBeenCalledWith("ws_1", LINKS);
    });

    it("is absent with one source (no conflict)", async () => {
      (storage.getSignalKrLinks as any).mockResolvedValue([LINKS[0]]);
      const result = await getKrDetails({ keyResultId: "k_fresh" }, baseCtx as any);
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.data).not.toHaveProperty("sourceConflict");
    });

    it("a conflict read failure leaves the KR details intact", async () => {
      (storage.getSignalKrLinks as any).mockRejectedValue(new Error("pool timeout"));
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const result = await getKrDetails({ keyResultId: "k_fresh" }, baseCtx as any);
      expect(result.status).toBe("ok");
      err.mockRestore();
    });
  });

  // The stored status is written at check-in and goes stale; the map and the UI
  // re-derive it from the plan period (2026-11-17 prod: tool said on_track,
  // map said at_risk). 67% done with ~88% of the year gone is at_risk.
  it("returns the live status from the plan period, not the stored one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
    try {
      (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({
        id: "k_1", title: "Audience growth", description: null, status: "on_track",
        currentValue: "67", baseline: "0", target: "100", unit: "%",
        measurementFrequency: null, ownerId: null, objectiveId: "o_1",
      });
      (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", title: "Grow", planId: "p_1" });
      (storage.getPlan as any).mockResolvedValue({
        id: "p_1", name: "2026", workspaceId: "ws_1",
        timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31",
      });
      (storage.getKRCheckins as any).mockResolvedValue([]);
      (storageScoped.getInitiativesForKeyResultInWorkspace as any).mockResolvedValue([]);
      (storageScoped.getKrRelationshipsInWorkspace as any).mockResolvedValue([]);

      const result = await getKrDetails({ keyResultId: "k_1" }, baseCtx as any);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.data.status).toBe("at_risk");
      expect(result.data.statusBasis).toBe(
        "67% of the way from baseline to target with 89% of the plan period gone. " +
        "On track needs at least 89%, at risk at least 62%, below that is behind.",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  describe("by title, for a Key Result the prompt's list leaves out", () => {
    const find = () => storageScoped.findKeyResultsByTitleInWorkspace as any;
    const match = (id: string, title: string) => ({ id, title, planName: "2026" });

    it("reads the one Key Result whose title matches, in the caller's workspace", async () => {
      find().mockResolvedValue([match("k_9", "LinkedIn audience and engagement growth")]);
      (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue(undefined);
      await getKrDetails({ title: "LinkedIn growth" }, baseCtx as any);
      expect(find()).toHaveBeenCalledWith("LinkedIn growth", "ws_1");
      expect(storageScoped.getKeyResultInWorkspace).toHaveBeenCalledWith("k_9", "ws_1");
    });

    it("takes the exact title when it is one of several matches", async () => {
      find().mockResolvedValue([match("k_1", "LinkedIn growth"), match("k_2", "LinkedIn growth in MENA")]);
      (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue(undefined);
      await getKrDetails({ title: "linkedin growth " }, baseCtx as any);
      expect(storageScoped.getKeyResultInWorkspace).toHaveBeenCalledWith("k_1", "ws_1");
    });

    it("lists several matches by title and id instead of picking one", async () => {
      find().mockResolvedValue([match("k_1", "LinkedIn growth Q1"), match("k_2", "LinkedIn growth in MENA")]);
      const result = await getKrDetails({ title: "LinkedIn growth" }, baseCtx as any);
      expect(result.status).toBe("not_found");
      if (result.status !== "not_found") return;
      expect(result.reason).toContain('"LinkedIn growth Q1" (plan "2026") [KR_ID:k_1]');
      expect(result.reason).toContain("[KR_ID:k_2]");
      expect(storageScoped.getKeyResultInWorkspace).not.toHaveBeenCalled();
    });

    it("says so when nothing matches, and when neither id nor title is given", async () => {
      find().mockResolvedValue([]);
      const none = await getKrDetails({ title: "Churn" }, baseCtx as any);
      expect(none).toMatchObject({ status: "not_found" });
      if (none.status === "not_found") expect(none.reason).toContain('every word of "Churn"');
      expect(await getKrDetails({}, baseCtx as any)).toMatchObject({ status: "not_found" });
    });
  });
});
