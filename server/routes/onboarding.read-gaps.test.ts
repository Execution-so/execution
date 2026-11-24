// server/routes/onboarding.read-gaps.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _r: any, n: any) => { req.user = { id: "u1" }; n(); },
  requireWorkspace: (req: any, _r: any, n: any) => { req.workspaceId = req.workspaceId ?? "ws"; n(); },
  requireEditor: (_req: any, _r: any, n: any) => n(),
  requireOwner: (_req: any, _r: any, n: any) => n(),
  requireSystemAdmin: (_req: any, _r: any, n: any) => n(),
}));

const gapStore = vi.hoisted(() => ({
  setReadGapDemand: vi.fn().mockResolvedValue(undefined),
  aggregateReadGaps: vi.fn().mockResolvedValue([]),
  upsertReadGap: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/onboarding/gap-store", () => ({
  setReadGapDemand: gapStore.setReadGapDemand,
  aggregateReadGaps: gapStore.aggregateReadGaps,
  upsertReadGap: gapStore.upsertReadGap,
}));

vi.mock("../lib/onboarding/metric-resolver", () => ({
  RESOLVER_VERSION: "v1",
}));

// Stub all other onboarding.ts deps
vi.mock("../storage", () => ({
  getDraftOnboardingPlanForWorkspace: vi.fn(),
  getPlan: vi.fn(),
  createAuditLog: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
  getPulseConversation: vi.fn(),
}));
vi.mock("../db", () => ({ db: { transaction: vi.fn() }, pool: {} }));
vi.mock("../lib/integrations/composio/client", () => ({ isComposioConfigured: vi.fn(() => false) }));
vi.mock("../lib/onboarding/reading-sampler", () => ({
  startReadingRun: vi.fn(),
  getReadingStatus: vi.fn(),
  reconstructStatusFromSignals: vi.fn(),
  buildConnectedToolsBlock: vi.fn(),
}));
vi.mock("../lib/onboarding/signal-engine", () => ({
  startSignalRun: vi.fn(),
  getSignalStatus: vi.fn(),
}));

// Stub system-admin.ts deps
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../lib/email-templates", () => ({ renderBetaApprovalEmail: vi.fn() }));

import onboardingRouter from "./onboarding";
import systemAdminRouter from "./system-admin";
import { getPulseConversation } from "../storage";
import { getSignalStatus } from "../lib/onboarding/signal-engine";

function handler(router: any, method: "patch" | "get" | "post", path: string) {
  for (const l of (router as any).stack) {
    if (l.route?.path === path && l.route.methods?.[method]) {
      return l.route.stack.at(-1).handle;
    }
  }
  throw new Error(`${method} ${path} not found in router`);
}

function res() {
  const r: any = { json: vi.fn(), status: vi.fn(() => r) };
  return r;
}

describe("PATCH /read-gaps/:id/demand (onboarding router)", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("calls setReadGapDemand with id and workspaceId and returns success", async () => {
    const r = res();
    const req = { workspaceId: "ws", params: { id: "g1" } };
    await handler(onboardingRouter, "patch", "/read-gaps/:id/demand")(req, r, () => {});
    expect(gapStore.setReadGapDemand).toHaveBeenCalledWith("g1", "ws");
    expect(r.json).toHaveBeenCalledWith({ success: true });
  });

  it("returns 500 on error", async () => {
    gapStore.setReadGapDemand.mockRejectedValueOnce(new Error("db fail"));
    const r = res();
    const req = { workspaceId: "ws", params: { id: "g1" } };
    await handler(onboardingRouter, "patch", "/read-gaps/:id/demand")(req, r, () => {});
    expect(r.status).toHaveBeenCalledWith(500);
    expect(r.json).toHaveBeenCalledWith({ success: false, error: "Failed to set demand" });
  });
});

describe("GET /read-gaps (system-admin router)", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("returns aggregated rows", async () => {
    const row = { tool: "amplitude", targetKey: "mau", reason: "not_found", occurrences: 3, demandCount: 1 };
    gapStore.aggregateReadGaps.mockResolvedValueOnce([row]);
    const r = res();
    await handler(systemAdminRouter, "get", "/read-gaps")({}, r, () => {});
    expect(gapStore.aggregateReadGaps).toHaveBeenCalled();
    expect(r.json).toHaveBeenCalledWith({
      success: true,
      data: expect.arrayContaining([expect.objectContaining({ tool: "amplitude" })]),
    });
  });

  it("returns 500 on error", async () => {
    gapStore.aggregateReadGaps.mockRejectedValueOnce(new Error("db fail"));
    const r = res();
    await handler(systemAdminRouter, "get", "/read-gaps")({}, r, () => {});
    expect(r.status).toHaveBeenCalledWith(500);
    expect(r.json).toHaveBeenCalledWith({ success: false, error: "Failed to load read gaps" });
  });
});

describe("POST /read-gaps (onboarding router)", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("re-derives from the run and writes a wrong_value+demand gap", async () => {
    (getPulseConversation as any).mockResolvedValue({ workspaceId: "ws", userId: "u1" });
    (getSignalStatus as any).mockResolvedValue({
      status: "done-with-signals", cards: [],
      agenticReads: [{ tool: "posthog", metricKey: "wau", label: "Weekly active users", value: 1234, unit: "count" }],
    });
    const r = res();
    const req = { workspaceId: "ws", user: { id: "u1" }, body: { conversationId: "c1", tool: "posthog", metricKey: "wau" } };
    await handler(onboardingRouter, "post", "/read-gaps")(req, r, () => {});
    expect(gapStore.upsertReadGap).toHaveBeenCalledWith(expect.objectContaining({
      tool: "posthog", targetKey: "wau", targetPhrase: "Weekly active users",
      reason: "wrong_value", demand: true,
      contextJson: { flaggedValue: 1234, unit: "count", source: "user_flag" },
    }));
    expect(r.json).toHaveBeenCalledWith({ success: true });
  });

  it("rejects (400) a metric not present in the run", async () => {
    (getPulseConversation as any).mockResolvedValue({ workspaceId: "ws", userId: "u1" });
    (getSignalStatus as any).mockResolvedValue({ status: "done-empty", cards: [], agenticReads: [] });
    const r = res();
    const req = { workspaceId: "ws", user: { id: "u1" }, body: { conversationId: "c1", tool: "posthog", metricKey: "wau" } };
    await handler(onboardingRouter, "post", "/read-gaps")(req, r, () => {});
    expect(r.status).toHaveBeenCalledWith(400);
    expect(gapStore.upsertReadGap).not.toHaveBeenCalled();
  });

  it("returns 404 when the conversation belongs to another workspace", async () => {
    (getPulseConversation as any).mockResolvedValue({ workspaceId: "other", userId: "u1" });
    const r = res();
    const req = { workspaceId: "ws", user: { id: "u1" }, body: { conversationId: "c1", tool: "posthog", metricKey: "wau" } };
    await handler(onboardingRouter, "post", "/read-gaps")(req, r, () => {});
    expect(r.status).toHaveBeenCalledWith(404);
    expect(gapStore.upsertReadGap).not.toHaveBeenCalled();
  });

  it("returns 404 when the conversation belongs to another user", async () => {
    (getPulseConversation as any).mockResolvedValue({ workspaceId: "ws", userId: "other" });
    const r = res();
    const req = { workspaceId: "ws", user: { id: "u1" }, body: { conversationId: "c1", tool: "posthog", metricKey: "wau" } };
    await handler(onboardingRouter, "post", "/read-gaps")(req, r, () => {});
    expect(r.status).toHaveBeenCalledWith(404);
    expect(gapStore.upsertReadGap).not.toHaveBeenCalled();
  });

  it("rejects (400) a malformed body", async () => {
    const r = res();
    const req = { workspaceId: "ws", user: { id: "u1" }, body: { conversationId: "c1" } };
    await handler(onboardingRouter, "post", "/read-gaps")(req, r, () => {});
    expect(r.status).toHaveBeenCalledWith(400);
    expect(gapStore.upsertReadGap).not.toHaveBeenCalled();
  });
});
