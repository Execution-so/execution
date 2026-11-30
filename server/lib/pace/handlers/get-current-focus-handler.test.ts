import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  getPlan: vi.fn(),
  getInitiative: vi.fn(),
  getStrategyRoom: vi.fn(),
}));
vi.mock("../../roadmaps/storage", () => ({ getRoadmapInWorkspace: vi.fn() }));
vi.mock("../../../storage-scoped", () => ({
  getKeyResultInWorkspace: vi.fn(),
  getObjectiveInWorkspace: vi.fn(),
}));

import { resolveCurrentFocus } from "./get-current-focus-handler";
import * as storage from "../../../storage";
import { matchRoutePattern } from "../route-patterns";
import * as roadmapStorage from "../../roadmaps/storage";
import * as storageScoped from "../../../storage-scoped";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("resolveCurrentFocus", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns {kind:'none'} when pageContext missing", async () => {
    const result = await resolveCurrentFocus({}, baseCtx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "none", id: null, name: null, workspaceScope: { workspaceId: "ws_1" } },
    });
  });

  it("returns {kind:'none'} on list pages (no matching pattern)", async () => {
    const ctx = { ...baseCtx, pageContext: { pathname: "/initiatives" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toMatchObject({ status: "ok", data: { kind: "none", id: null } });
  });

  it("resolves /plans/:id to a plan when ownership matches", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3 Plans", workspaceId: "ws_1" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/p_1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "plan", id: "p_1", name: "Q3 Plans", workspaceScope: { workspaceId: "ws_1" } },
    });
  });

  it("returns not_found on cross-workspace plan ID (zero leakage)", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Other Plan", workspaceId: "ws_OTHER" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/p_1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });

  it("returns not_found when plan ID does not exist", async () => {
    (storage.getPlan as any).mockResolvedValue(undefined);
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/missing" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toMatchObject({ status: "not_found" });
  });

  it("resolves /initiatives/:id to an initiative", async () => {
    (storage.getInitiative as any).mockResolvedValue({ id: "i_1", title: "Onboarding revamp", workspaceId: "ws_1" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/initiatives/i_1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "initiative", id: "i_1", name: "Onboarding revamp", workspaceScope: { workspaceId: "ws_1" } },
    });
  });

  it("resolves /plans/:id?kr=<uuid> to a kr when KR belongs to the same plan", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({ id: "k_1", title: "Increase NPS to 60", objectiveId: "o_1" });
    (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_1", planId: "p_1" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/p_1?kr=k_1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "kr", id: "k_1", name: "Increase NPS to 60", workspaceScope: { workspaceId: "ws_1" } },
    });
  });

  it("returns not_found when ?kr= points to a KR from a different plan (cross-plan leak guard)", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue({ id: "k_OTHER", title: "Secret KR title", objectiveId: "o_OTHER" });
    (storageScoped.getObjectiveInWorkspace as any).mockResolvedValue({ id: "o_OTHER", planId: "p_OTHER" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/p_1?kr=k_OTHER" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "not_found",
      reason: expect.stringContaining("not found"),
    });
  });

  it("returns not_found on cross-workspace KR (scoped reader returns undefined, zero leakage)", async () => {
    (storage.getPlan as any).mockResolvedValue({ id: "p_1", name: "Q3", workspaceId: "ws_1" });
    (storageScoped.getKeyResultInWorkspace as any).mockResolvedValue(undefined);
    const ctx = { ...baseCtx, pageContext: { pathname: "/plans/p_1?kr=k_OTHER" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "not_found",
      reason: expect.stringContaining("not found"),
    });
  });

  it("resolves /strategy-rooms/:roomId to a room", async () => {
    (storage.getStrategyRoom as any).mockResolvedValue({ id: "r_1", title: "Q3 Strategy Sync", workspaceId: "ws_1" });
    const ctx = { ...baseCtx, pageContext: { pathname: "/strategy-rooms/r_1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "room", id: "r_1", name: "Q3 Strategy Sync", workspaceScope: { workspaceId: "ws_1" } },
    });
  });

  // protects=Pace knows which saved roadmap is open; fails_when=a roadmap URL resolves to none or the wrong fields
  it("matches /roadmap/:id and not a bare /roadmap", () => {
    expect(matchRoutePattern("/roadmap/r1")).toEqual({ kind: "roadmap", id: "r1" });
    expect(matchRoutePattern("/roadmap")).toBeNull();
  });

  it("resolves /roadmap/:id to name, view type and grouping", async () => {
    (roadmapStorage.getRoadmapInWorkspace as any).mockResolvedValue({ id: "r1", name: "By team", viewType: "timeline", config: { groupBy: "team" } });
    const ctx = { ...baseCtx, pageContext: { pathname: "/roadmap/r1" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({
      status: "ok",
      data: { kind: "roadmap", id: "r1", name: "By team", roadmap: { viewType: "timeline", groupBy: "team" }, workspaceScope: { workspaceId: "ws_1" } },
    });
    expect(roadmapStorage.getRoadmapInWorkspace).toHaveBeenCalledWith("r1", "ws_1");
  });

  // protects=another workspace's roadmap looks like a missing one; fails_when=the scoped reader's null becomes anything but not_found
  it("returns not_found when the scoped reader finds no roadmap", async () => {
    (roadmapStorage.getRoadmapInWorkspace as any).mockResolvedValue(null);
    const ctx = { ...baseCtx, pageContext: { pathname: "/roadmap/r_OTHER" } };
    const result = await resolveCurrentFocus({}, ctx as any);
    expect(result).toEqual({ status: "not_found", reason: expect.stringContaining("not found") });
  });
});
