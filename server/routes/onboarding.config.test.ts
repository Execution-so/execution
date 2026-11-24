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
    req.workspaceRole = "owner";
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

// onboarding.ts pulls several storage helpers; partial-mock just enough to load.
const storageMocks = vi.hoisted(() => ({
  getDraftOnboardingPlanForWorkspace: vi.fn(),
  getPlan: vi.fn(),
  getWorkspace: vi.fn(),
  createAuditLog: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
}));
vi.mock("../storage", () => storageMocks);

const createSampleData = vi.hoisted(() => vi.fn());
vi.mock("../lib/onboarding/sample-data", () => ({ createSampleData }));

const createQuickStartPlan = vi.hoisted(() => vi.fn());
vi.mock("../lib/onboarding/quick-start", () => ({ createQuickStartPlan }));

// onboarding.ts imports db for transactions; stub it out.
vi.mock("../db", () => ({
  db: { transaction: vi.fn() },
  pool: {} as any,
}));

// The config endpoint asks the real provider whether a model can be reached.
// No workspace here has a policy of its own, so the answer comes from the env.
vi.mock("../lib/ai/policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async () => ({ policy: null, byokProviderKey: null })),
}));

// The config endpoint imports isComposioConfigured; stub it so tests control the env-flag behavior.
vi.mock("../lib/integrations/composio/client", () => ({
  isComposioConfigured: vi.fn(() => false),
}));

import onboardingRouter from "./onboarding";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", onboardingRouter);
  return app;
}

beforeEach(() => { authState.authed = true; authState.member = true; vi.clearAllMocks(); });
afterEach(() => {
  delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
  delete process.env.PACE_COMPOSIO_CONNECT_ENABLED;
  vi.unstubAllEnvs();
});

describe("GET /api/onboarding/config", () => {
  it("reports connectReadingEnabled=false when the flag is OFF", async () => {
    delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
    const res = await request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.connectReadingEnabled).toBe(false);
  });

  it("reports connectReadingEnabled=true when the flag is ON", async () => {
    process.env.ONBOARDING_CONNECT_READING_ENABLED = "true";
    const res = await request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1");
    expect(res.status).toBe(200);
    expect(res.body.data.connectReadingEnabled).toBe(true);
  });

  it("reports composioConnectEnabled mirroring the env (false when COMPOSIO key absent)", async () => {
    delete process.env.PACE_COMPOSIO_CONNECT_ENABLED;
    const res = await request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1");
    expect(res.body.data).toHaveProperty("composioConnectEnabled");
    expect(typeof res.body.data.composioConnectEnabled).toBe("boolean");
  });

  it("requires auth + workspace", async () => {
    authState.authed = false;
    const res = await request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1");
    expect(res.status).toBe(401);
  });

  // fails_when=the interview screen cannot tell a server with no AI key from one that has one
  it("reports whether a model can be reached: one key is enough, Anthropic or an OpenAI-compatible endpoint", async () => {
    const aiConfigured = async () =>
      (await request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1")).body.data.aiConfigured;
    expect(await aiConfigured()).toBe(true);

    vi.stubEnv("MY_ANTHROPIC_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await aiConfigured()).toBe(false);

    vi.stubEnv("AI_PROVIDER_KIND", "openai-compat");
    expect(await aiConfigured()).toBe(false);
    vi.stubEnv("AI_API_KEY", "local");
    expect(await aiConfigured()).toBe(true);
  });
});

describe("sample data, self-hosted installs only", () => {
  const post = () => request(makeApp()).post("/api/onboarding/sample-data").set("x-workspace-id", "ws-1");

  it("the config flag follows SELF_HOSTED", async () => {
    const get = () => request(makeApp()).get("/api/onboarding/config").set("x-workspace-id", "ws-1");
    vi.stubEnv("SELF_HOSTED", "");
    expect((await get()).body.data.sampleDataAvailable).toBe(false);
    vi.stubEnv("SELF_HOSTED", "true");
    expect((await get()).body.data.sampleDataAvailable).toBe(true);
  });

  it("does not exist on Cloud", async () => {
    vi.stubEnv("SELF_HOSTED", "");
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: false });
    const res = await post();
    expect(res.status).toBe(404);
    expect(createSampleData).not.toHaveBeenCalled();
  });

  it("refuses a workspace that has finished onboarding", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: true });
    const res = await post();
    expect(res.status).toBe(409);
    expect(createSampleData).not.toHaveBeenCalled();
  });

  it("creates the sample plan for the caller's workspace and records it", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: false });
    createSampleData.mockResolvedValue({ planId: "plan-9" });
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { planId: "plan-9" } });
    expect(createSampleData).toHaveBeenCalledWith({ workspaceId: "ws-1", userId: "u-1", workspaceRole: "owner" });
    expect(storageMocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "onboarding_sample_data_created", workspaceId: "ws-1", entityId: "plan-9" }),
    );
  });

  it("writes no audit row when the sample data fails", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: false });
    createSampleData.mockRejectedValue(new Error("boom"));
    const res = await post();
    expect(res.status).toBe(500);
    expect(storageMocks.createAuditLog).not.toHaveBeenCalled();
  });
});

describe("quick start, every edition", () => {
  const post = (keyResults: unknown) =>
    request(makeApp()).post("/api/onboarding/quick-start").set("x-workspace-id", "ws-1").send({ keyResults });
  const fresh = () => storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: false });

  it("creates the plan on Cloud too, from trimmed Key Results, and records how many", async () => {
    vi.stubEnv("SELF_HOSTED", "");
    fresh();
    createQuickStartPlan.mockResolvedValue({ planId: "plan-7" });
    const res = await post([
      { title: "  Weekly active teams  ", from: 40, to: 120, unit: " teams " },
      { title: "Ship the importer" },
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { planId: "plan-7" } });
    expect(createQuickStartPlan).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "u-1",
      workspaceRole: "owner",
      keyResults: [{ title: "Weekly active teams", from: 40, to: 120, unit: "teams" }, { title: "Ship the importer" }],
    });
    expect(storageMocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "onboarding_quick_start_created",
        workspaceId: "ws-1",
        entityId: "plan-7",
        metadata: { keyResults: 2 },
      }),
    );
  });

  it.each([
    ["no Key Results", []],
    ["more than three", [{ title: "One" }, { title: "Two" }, { title: "Three" }, { title: "Four" }]],
    ["a title of one character", [{ title: " a " }]],
    ["a start with no end", [{ title: "Churn", from: 5 }]],
    ["a number past what the column holds", [{ title: "Revenue", to: 1e16 }]],
    ["a number sent as text", [{ title: "Revenue", to: "120" }]],
  ])("refuses %s and writes nothing", async (_name, keyResults) => {
    fresh();
    const res = await post(keyResults);
    expect(res.status).toBe(400);
    expect(createQuickStartPlan).not.toHaveBeenCalled();
  });

  it("says where the end is missing, so the form can point at the field", async () => {
    fresh();
    const res = await post([{ title: "Churn", from: 5 }]);
    expect(res.body.details.fieldErrors.keyResults).toEqual([
      "Add where this number should end, or leave both numbers empty",
    ]);
  });

  it("refuses a workspace that has finished onboarding", async () => {
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", onboardingCompleted: true });
    const res = await post([{ title: "Ship the importer" }]);
    expect(res.status).toBe(409);
    expect(createQuickStartPlan).not.toHaveBeenCalled();
  });

  it("answers 404 for a workspace that is gone", async () => {
    storageMocks.getWorkspace.mockResolvedValue(undefined);
    const res = await post([{ title: "Ship the importer" }]);
    expect(res.status).toBe(404);
    expect(createQuickStartPlan).not.toHaveBeenCalled();
  });

  it("writes no audit row when the plan could not be saved", async () => {
    fresh();
    createQuickStartPlan.mockRejectedValue(new Error("boom"));
    const res = await post([{ title: "Ship the importer" }]);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Could not save your Key Results");
    expect(storageMocks.createAuditLog).not.toHaveBeenCalled();
  });
});
