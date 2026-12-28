/**
 * POST /api/pulse/chat with `expectsStream: true` — persist-only short-circuit.
 *
 * Bucket 2 v1 contract (spec §289 + plan §Task 8): when the body carries
 * `expectsStream: true`, the handler should persist the user message + ensure
 * the conversation exists + run the budget gate (codex X1), then return
 * `{messageId, conversationId}` IMMEDIATELY — no Anthropic call, no
 * `runToolLoop`, no `consumeTokens`. The frontend hook then mints a stream
 * token from `/chat/stream/token` and opens SSE.
 *
 * Without this branch, the hook's persist call would burn through the full
 * non-streaming loop, then SSE would do it again — double-billed turns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

vi.mock("../lib/auth", () => ({
  generateInvitationToken: vi.fn(() => "fake"),
  getInvitationExpiry: vi.fn(() => new Date(Date.now() + 86400_000)),
}));

const {
  addPulseMessageMock,
  getOrCreatePulseConversationMock,
  updateConversationTitleMock,
  updateConversationTimestampMock,
} = vi.hoisted(() => ({
  addPulseMessageMock: vi.fn(),
  getOrCreatePulseConversationMock: vi.fn(),
  updateConversationTitleMock: vi.fn(),
  updateConversationTimestampMock: vi.fn(),
}));

vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>("../storage");
  return {
    ...actual,
    addPulseMessage: addPulseMessageMock,
    getOrCreatePulseConversation: getOrCreatePulseConversationMock,
    updateConversationTitle: updateConversationTitleMock,
    updateConversationTimestamp: updateConversationTimestampMock,
    getWorkspace: vi.fn(),
  };
});

vi.mock("../lib/billing/token-tracker", async () => {
  const actual = await vi.importActual<typeof import("../lib/billing/token-tracker")>(
    "../lib/billing/token-tracker",
  );
  return {
    ...actual,
    checkTokenBudget: vi.fn(),
    consumeTokens: vi.fn(),
  };
});

vi.mock("../middleware/rate-limit", () => ({
  clientIp: (req: any) => req.ip,
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  onboardingLimiter: (_req: any, _res: any, next: any) => next(),
  preWorkspaceOnboardingLimiter: (_req: any, _res: any, next: any) => next(),
  paceLimiter: (_req: any, _res: any, next: any) => next(),
}));

// T9: requireWorkspace authorizes the HEADER workspace; the handler reads the
// BODY field. Held in a hoisted box so a test can make them disagree.
const { authState } = vi.hoisted(() => ({
  authState: { workspaceId: undefined as string | undefined },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = {
      id: "u-1",
      email: "u@example.com",
      fullName: "Test User",
      jobTitle: null,
    };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = "editor";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

import pulseRouter from "./pulse";
import { checkTokenBudget } from "../lib/billing/token-tracker";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
  return app;
}

const WORKSPACE_ID = "00000000-0000-0000-0000-0000000000a1";

beforeEach(() => {
  vi.clearAllMocks();
  authState.workspaceId = WORKSPACE_ID;
  addPulseMessageMock.mockResolvedValue({ id: "msg-new", role: "user" });
  getOrCreatePulseConversationMock.mockResolvedValue({
    id: "conv-1",
    title: null,
    workspaceId: WORKSPACE_ID,
    userId: "u-1",
  });
  updateConversationTitleMock.mockResolvedValue(undefined);
  updateConversationTimestampMock.mockResolvedValue(undefined);
  (checkTokenBudget as any).mockResolvedValue({
    allowed: true,
    budget: 50000,
    used: 100,
    tier: "pro",
    isTrialing: false,
    usagePercent: 0.2,
  });
});

describe("POST /api/pulse/chat with expectsStream:true", () => {
  it("persists user message + returns {messageId, conversationId} without invoking the AI loop", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat")
      .send({
        message: "investigate drift in 2026 Annual Strategy",
        workspaceId: WORKSPACE_ID,
        expectsStream: true,
      });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { messageId: "msg-new", conversationId: "conv-1" },
    });
    // X1: budget gate preserved on the persist path
    expect(checkTokenBudget).toHaveBeenCalledWith(WORKSPACE_ID);
    // User message is persisted exactly once (role: "user")
    expect(addPulseMessageMock).toHaveBeenCalledTimes(1);
    expect(addPulseMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        role: "user",
        content: "investigate drift in 2026 Annual Strategy",
      }),
    );
    // CRITICAL: short-circuit means NO `response` field, NO assistant message
    expect(res.body.data.response).toBeUndefined();
    expect(res.body.data.aiResponse).toBeUndefined();
  });

  it("T9 Important 3: a body workspaceId that disagrees with the authorized one is 403, not silently honored", async () => {
    // requireWorkspace validated the HEADER workspace; everything downstream -
    // including which provider, endpoint and API key the request runs on -
    // keyed off the BODY field. An authenticated non-member could otherwise
    // drive a prompt through a sovereign workspace's private endpoint on that
    // workspace's key. 403 rather than preferring the header, so a user in
    // several workspaces gets a loud error instead of a silent reroute.
    authState.workspaceId = "00000000-0000-0000-0000-0000000000b2";
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat")
      .send({ message: "hi", workspaceId: WORKSPACE_ID, expectsStream: true });
    expect(res.status).toBe(403);
    expect(addPulseMessageMock).not.toHaveBeenCalled();
    expect(checkTokenBudget).not.toHaveBeenCalled();
  });

  it("X1: returns 429 when budget gate denies, even on expectsStream path", async () => {
    (checkTokenBudget as any).mockResolvedValueOnce({
      allowed: false,
      budget: 50000,
      used: 50000,
      tier: "free",
      isTrialing: false,
      usagePercent: 1.0,
    });
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat")
      .send({
        message: "anything",
        workspaceId: WORKSPACE_ID,
        expectsStream: true,
      });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("AI token limit reached");
  });

  it("F4 PR B: a body without expectsStream is persist-only too, the model is never called", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat")
      .send({ message: "hello", workspaceId: WORKSPACE_ID });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { messageId: "msg-new", conversationId: "conv-1" } });
    expect(addPulseMessageMock).toHaveBeenCalledTimes(1);
    expect(addPulseMessageMock).toHaveBeenCalledWith(expect.objectContaining({ role: "user" }));
  });
});
