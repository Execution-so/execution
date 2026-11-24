import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
});

vi.mock("@anthropic-ai/sdk", () => ({ default: class { constructor(_o: unknown) {} } }));

const authState = { authed: true, member: true, userId: "u-1", workspaceId: "ws-1" };
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!authState.authed) return res.status(401).json({ error: "Unauthorized" });
    req.user = { id: authState.userId };
    next();
  },
  requireWorkspace: (req: any, res: any, next: any) => {
    if (!authState.member) return res.status(403).json({ error: "Not a member" });
    req.workspaceId = req.headers["x-workspace-id"] ?? authState.workspaceId;
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

// onboarding.ts pulls several storage helpers; partial-mock just enough to load,
// plus getPulseConversation which the signals routes use for ownership checks.
// Use vi.hoisted so the fn ref exists before the vi.mock factory runs.
const { getPulseConversationMock } = vi.hoisted(() => ({
  getPulseConversationMock: vi.fn(),
}));
vi.mock("../storage", () => ({
  getDraftOnboardingPlanForWorkspace: vi.fn(),
  getPlan: vi.fn(),
  createAuditLog: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
  getPulseConversation: getPulseConversationMock,
}));

// onboarding.ts imports db for transactions; stub it out.
vi.mock("../db", () => ({
  db: { transaction: vi.fn() },
  pool: {} as any,
}));

// The config endpoint imports isComposioConfigured; stub it.
vi.mock("../lib/integrations/composio/client", () => ({
  isComposioConfigured: vi.fn(() => false),
}));

// Mock the reading-sampler (required by onboarding.ts imports).
vi.mock("../lib/onboarding/reading-sampler", () => ({
  startReadingRun: vi.fn(),
  getReadingStatus: vi.fn(),
  reconstructStatusFromSignals: vi.fn(),
  buildConnectedToolsBlock: vi.fn(),
}));

// Mock the signal-engine — route tests only assert dispatch; no DB/live work.
const { startSignalRun, getSignalStatus } = vi.hoisted(() => ({
  startSignalRun: vi.fn(),
  getSignalStatus: vi.fn(),
}));
vi.mock("../lib/onboarding/signal-engine", () => ({
  startSignalRun,
  getSignalStatus,
}));

import onboardingRouter from "./onboarding";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", onboardingRouter);
  return app;
}

const OWNED_CONV = { id: "conv-1", workspaceId: "ws-1", userId: "u-1", strategyRoomId: null };

beforeEach(() => {
  authState.authed = true;
  authState.member = true;
  vi.clearAllMocks();
  // Default: conversation owned by the test workspace+user.
  getPulseConversationMock.mockResolvedValue(OWNED_CONV);
});
afterEach(() => {
  delete process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED;
});

// ── flag-gate tests ────────────────────────────────────────────────────────────

describe("signals routes — flag OFF → 404", () => {
  it("POST /signals/start → 404 when flag is OFF", async () => {
    delete process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED;
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(startSignalRun).not.toHaveBeenCalled();
  });

  it("GET /signals/status → 404 when flag is OFF", async () => {
    delete process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED;
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(getSignalStatus).not.toHaveBeenCalled();
  });
});

// ── flag ON tests ──────────────────────────────────────────────────────────────

describe("signals routes — flag ON", () => {
  beforeEach(() => {
    process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED = "true";
  });

  // POST /signals/start — happy path
  it("POST /signals/start happy path: calls startSignalRun and returns the wire", async () => {
    const wire = { status: "running", cards: [] };
    startSignalRun.mockResolvedValue(wire);

    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-1" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(wire);
    expect(startSignalRun).toHaveBeenCalledWith({
      conversationId: "conv-1",
      userId: "u-1",
      workspaceId: "ws-1",
    });
  });

  // POST /signals/start — engine throws → 500
  it("POST /signals/start → 500 when startSignalRun throws", async () => {
    startSignalRun.mockRejectedValue(new Error("db exploded"));
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-1" });
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });

  // POST /signals/start — missing conversationId → 400
  it("POST /signals/start → 400 when conversationId is missing", async () => {
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({});
    expect(res.status).toBe(400);
    expect(startSignalRun).not.toHaveBeenCalled();
  });

  // POST /signals/start — conversation not found → 404
  it("POST /signals/start → 404 when conversation not found", async () => {
    getPulseConversationMock.mockResolvedValue(null);
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-missing" });
    expect(res.status).toBe(404);
    expect(startSignalRun).not.toHaveBeenCalled();
  });

  // POST /signals/start — conversation owned by another workspace → 404
  it("POST /signals/start → 404 when conversation belongs to a different workspace", async () => {
    getPulseConversationMock.mockResolvedValue({ ...OWNED_CONV, workspaceId: "ws-other" });
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(startSignalRun).not.toHaveBeenCalled();
  });

  // POST /signals/start — conversation owned by another user → 404
  it("POST /signals/start → 404 when conversation belongs to a different user", async () => {
    getPulseConversationMock.mockResolvedValue({ ...OWNED_CONV, userId: "u-other" });
    const res = await request(makeApp())
      .post("/api/onboarding/signals/start")
      .set("x-workspace-id", "ws-1")
      .send({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(startSignalRun).not.toHaveBeenCalled();
  });

  // GET /signals/status — happy path (wire returned)
  it("GET /signals/status returns the wire when getSignalStatus resolves", async () => {
    const wire = { status: "done", cards: [{ type: "velocity", title: "Shipping fast" }] };
    getSignalStatus.mockResolvedValue(wire);

    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(wire);
    expect(getSignalStatus).toHaveBeenCalledWith("conv-1");
  });

  // GET /signals/status — getSignalStatus returns null → data: null (client keeps polling)
  it("GET /signals/status → data: null when getSignalStatus returns null", async () => {
    getSignalStatus.mockResolvedValue(null);

    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeNull();
  });

  // GET /signals/status — engine throws → 500
  it("GET /signals/status → 500 when getSignalStatus throws", async () => {
    getSignalStatus.mockRejectedValue(new Error("db exploded"));
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });

  // GET /signals/status — missing conversationId → 400
  it("GET /signals/status → 400 when conversationId is missing", async () => {
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1");
    expect(res.status).toBe(400);
    expect(getSignalStatus).not.toHaveBeenCalled();
  });

  // GET /signals/status — array query param (?conversationId=a&conversationId=b) → 400
  it("GET /signals/status → 400 when conversationId is a repeated (array) query param", async () => {
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: ["a", "b"] });
    expect(res.status).toBe(400);
    expect(getPulseConversationMock).not.toHaveBeenCalled();
    expect(getSignalStatus).not.toHaveBeenCalled();
  });

  // GET /signals/status — conversation not found → 404
  it("GET /signals/status → 404 when conversation not found", async () => {
    getPulseConversationMock.mockResolvedValue(null);
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-missing" });
    expect(res.status).toBe(404);
    expect(getSignalStatus).not.toHaveBeenCalled();
  });

  // GET /signals/status — conversation owned by another workspace → 404
  it("GET /signals/status → 404 when conversation belongs to a different workspace", async () => {
    getPulseConversationMock.mockResolvedValue({ ...OWNED_CONV, workspaceId: "ws-other" });
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(getSignalStatus).not.toHaveBeenCalled();
  });

  // GET /signals/status — conversation owned by another user → 404
  it("GET /signals/status → 404 when conversation belongs to a different user", async () => {
    getPulseConversationMock.mockResolvedValue({ ...OWNED_CONV, userId: "u-other" });
    const res = await request(makeApp())
      .get("/api/onboarding/signals/status")
      .set("x-workspace-id", "ws-1")
      .query({ conversationId: "conv-1" });
    expect(res.status).toBe(404);
    expect(getSignalStatus).not.toHaveBeenCalled();
  });
});
