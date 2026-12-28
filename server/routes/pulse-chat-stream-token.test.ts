import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// Set env vars before any module is imported (hoisted to top of file execution)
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

vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>("../storage");
  return {
    ...actual,
    getPulseConversation: vi.fn(),
    getPulseMessages: vi.fn(),
    getStrategyRoom: vi.fn(),
  };
});

vi.mock("../lib/auth/stream-token", () => {
  const idempotencyMap = new Map<string, string>();
  return {
    mintStreamToken: vi.fn((claims: any) => {
      const key = `${claims.userId}:${claims.workspaceId}:${claims.conversationId}:${claims.lastMessageId}`;
      const existing = idempotencyMap.get(key);
      if (existing) return { token: existing, expiresIn: 60 };
      const token = `fake-${Math.random().toString(36).slice(2)}`;
      idempotencyMap.set(key, token);
      return { token, expiresIn: 60 };
    }),
    verifyStreamToken: vi.fn(),
    __resetIdempotency: () => idempotencyMap.clear(),
  };
});

vi.mock("../middleware/rate-limit", () => ({
  clientIp: (req: any) => req.ip,
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  onboardingLimiter: (_req: any, _res: any, next: any) => next(),
  preWorkspaceOnboardingLimiter: (_req: any, _res: any, next: any) => next(),
  // Other limiters that pulse.ts may import
  paceLimiter: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: req.headers["x-test-user-id"] ?? "u-1" };
    next();
  },
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

import pulseRouter from "./pulse";
import { getPulseConversation, getPulseMessages, getStrategyRoom } from "../storage";
import { mintStreamToken } from "../lib/auth/stream-token";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
  return app;
}

// Posts to the mint route with the file's standard user/conversation/workspace,
// overridable per test.
const mint = (over: Record<string, unknown>) =>
  request(makeApp())
    .post("/api/pulse/chat/stream/token")
    .set("x-test-user-id", "u-1")
    .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  (mintStreamToken as any).__resetIdempotency?.();
});

describe("POST /api/pulse/chat/stream/token", () => {
  it("happy path: mints a token for a valid conversation + lastMessageId", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", role: "user", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    expect(res.status).toBe(200);
    expect(res.body.data.streamToken).toMatch(/^fake-/);
    expect(res.body.data.expiresIn).toBe(60);
  });

  it("idempotent: same key returns same token within 60s", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", role: "user", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const r1 = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    const r2 = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.body.data.streamToken).toBe(r1.body.data.streamToken);
  });

  it("404 if conversation belongs to another user (solo path), same answer as a missing one", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-OTHER", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Conversation not found" });
  });

  it("409 if lastMessageId doesn't match the latest message in the conversation", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    // getPulseMessages returns DESC order (newest first); newest is msg-2, not msg-1
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-2", conversationId: "conv-1", role: "user" },
      { id: "msg-1", conversationId: "conv-1", role: "user" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("conversation_diverged");
  });

  it("room: a newer assistant row does not block the mint", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-other", workspaceId: "ws-1", strategyRoomId: "room-1",
    });
    (getStrategyRoom as any).mockResolvedValue({ id: "room-1", workspaceId: "ws-1" });
    (getPulseMessages as any).mockResolvedValue([
      { id: "a1", role: "assistant" },
      { id: "q2", role: "user" },
    ]);
    const res = await mint({ lastMessageId: "q2" });
    expect(res.status).toBe(200);
    expect(res.body.data.streamToken).toBeTruthy();
  });

  it("room: a newer user row gets 409", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-other", workspaceId: "ws-1", strategyRoomId: "room-1",
    });
    (getStrategyRoom as any).mockResolvedValue({ id: "room-1", workspaceId: "ws-1" });
    (getPulseMessages as any).mockResolvedValue([
      { id: "q2", role: "user" },
      { id: "q1", role: "user" },
    ]);
    const res = await mint({ lastMessageId: "q1" });
    expect(res.status).toBe(409);
  });

  it("private chat: a newer assistant row still gets 409", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "a1", role: "assistant" },
      { id: "q1", role: "user" },
    ]);
    const res = await mint({ lastMessageId: "q1" });
    expect(res.status).toBe(409);
  });

  it("missing fields are still 400", async () => {
    const res = await mint({ lastMessageId: undefined });
    expect(res.status).toBe(400);
  });

  // Pace Bucket 2 v1.1: pageContext propagation through token claims so the
  // SSE handler can populate the NAVIGATION line in the system prompt.
  it("v1.1: forwards pageContext from body to mintStreamToken when provided", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({
        conversationId: "conv-1",
        workspaceId: "ws-1",
        lastMessageId: "msg-1",
        pageContext: {
          page: "Plan Detail",
          section: "OKR Management",
          pathname: "/plans/abc-123",
        },
      });
    expect(res.status).toBe(200);
    const mintArgs = (mintStreamToken as any).mock.calls[0][0];
    expect(mintArgs.pageContext).toEqual({
      page: "Plan Detail",
      section: "OKR Management",
      pathname: "/plans/abc-123",
    });
  });

  it("v1.1: back-compat — omitting pageContext is accepted (200) and not forwarded to mint", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({ conversationId: "conv-1", workspaceId: "ws-1", lastMessageId: "msg-1" });
    expect(res.status).toBe(200);
    const mintArgs = (mintStreamToken as any).mock.calls[0][0];
    expect(mintArgs.pageContext).toBeUndefined();
  });

  it("v1.1: 400 when pageContext is missing required fields (page/section)", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1", strategyRoomId: null,
    });
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", conversationId: "conv-1" },
    ]);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .set("x-test-user-id", "u-1")
      .send({
        conversationId: "conv-1",
        workspaceId: "ws-1",
        lastMessageId: "msg-1",
        // pathname-only is the exact buggy shape from PR #37 — server must reject
        pageContext: { pathname: "/plans/abc-123" },
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/pageContext/i);
  });
});
