import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  checkTokenBudget: vi.fn(),
  checkAlignment: vi.fn(async () => ({ alignmentScore: 80 })),
  isAiConfigured: vi.fn(async () => true),
  reportProgress: vi.fn(),
  tier: "free",
}));
vi.mock("../lib/ai/provider", () => ({ isAiConfigured: mocks.isAiConfigured }));

vi.mock("../middleware/api-key-auth", () => ({
  requireApiKey: (req: any, _res: any, next: any) => {
    req.workspaceId = "ws1";
    req.apiKeyId = "key1";
    next();
  },
}));
vi.mock("../lib/control-plane/rate-limiter", () => ({ controlPlaneRateLimiter: (_q: any, _s: any, n: any) => n() }));
vi.mock("../lib/control-plane/priorities", () => ({ getStrategicPriorities: vi.fn() }));
vi.mock("../lib/control-plane/progress-reporter", () => ({ reportProgress: mocks.reportProgress }));
vi.mock("../lib/control-plane/context-query", () => ({ queryContext: vi.fn() }));
vi.mock("../lib/control-plane/alignment-check", () => ({ checkAlignment: mocks.checkAlignment }));
vi.mock("../lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn(async () => {}) }));
vi.mock("../storage", () => ({ createAuditLog: vi.fn(async () => {}) }));
vi.mock("../lib/billing/token-tracker", () => ({ checkTokenBudget: mocks.checkTokenBudget }));
// "../db" is aliased to an inert stub by vitest.config.ts; tier-guard imports the real file, so name it.
vi.mock("../db.ts", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ subscriptionTier: mocks.tier }] }) }) }),
  },
}));

import controlPlane from "./control-plane";

const app = express().use(express.json()).use("/cp", controlPlane);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tier = "free";
  mocks.checkTokenBudget.mockResolvedValue({ allowed: true });
  mocks.isAiConfigured.mockResolvedValue(true);
});

describe("control plane on the free tier", () => {
  // protects=our AI bill: the API is open on free, so the model call must respect the token budget;
  // fails_when=the budget check is removed or runs after the model call;
  // no_claim=nothing about the context endpoint (context-query.test.ts).
  it("alignment-check returns 429 without calling the model once the budget is spent", async () => {
    mocks.checkTokenBudget.mockResolvedValue({ allowed: false });
    const res = await request(app).get("/cp/alignment-check").query({ description: "x" });
    expect(res.status).toBe(429);
    expect(mocks.checkAlignment).not.toHaveBeenCalled();
  });

  it("alignment-check runs while budget remains", async () => {
    const res = await request(app).get("/cp/alignment-check").query({ description: "x" });
    expect(res.status).toBe(200);
    expect(mocks.checkAlignment).toHaveBeenCalledOnce();
  });

  // fails_when=an agent calling a server with no AI key gets a bare 500 instead of the reason
  it("alignment-check answers 503 and names the missing AI key when no model can be reached", async () => {
    mocks.isAiConfigured.mockResolvedValue(false);
    const res = await request(app).get("/cp/alignment-check").query({ description: "x" });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/No AI key is configured/);
    expect(mocks.checkAlignment).not.toHaveBeenCalled();
  });

  // fails_when=an agent that sends an id this workspace does not have gets a bare 500
  // (progress-reporter.test.ts holds what the reporter itself does, on a real database)
  it("report-progress answers 404 when the reporter finds no such initiative here", async () => {
    mocks.reportProgress.mockResolvedValue(null);
    const res = await request(app).post("/cp/report-progress").send({ initiativeId: "not-ours" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Initiative not found" });
  });
});
