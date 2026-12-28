import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// protects=the Pace routes that check membership themselves refuse a locked workspace, after the membership check (D7);
// fails_when=one of these sites drops its isWorkspaceIdLocked check, or the check runs before membership;
// no_claim=storage and the lock lookup are stubs.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u-1", email: "u@x.com" };
    next();
  },
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  refuseLocked: (res: any) => res.status(402).json({ success: false, code: "TRIAL_ENDED", error: "trial ended" }),
}));
vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

const locked = vi.fn(async () => true);
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  isWorkspaceIdLocked: (id: string) => locked(id),
}));

const WS = "11111111-1111-4111-8111-111111111111";
const conv = { id: "conv-1", userId: "u-1", workspaceId: WS, strategyRoomId: null };
vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>("../storage");
  return {
    ...actual,
    getPulseConversation: vi.fn(async () => conv),
    getPulseMessages: vi.fn(async () => []),
    getWorkspaceMember: vi.fn(async () => ({ role: "owner" })),
    deleteConversation: vi.fn(async () => true),
  };
});
vi.mock("../lib/pulse-conversation-access", () => ({
  assertConversationAccess: vi.fn(async () => ({ ok: true, conversation: conv })),
}));

import { deleteConversation, getWorkspaceMember } from "../storage";
import pulseRouter from "./pulse";

const app = express();
app.use(express.json());
app.use("/api/pulse", pulseRouter);

beforeEach(() => {
  locked.mockResolvedValue(true);
  vi.mocked(getWorkspaceMember).mockResolvedValue({ role: "owner" } as any);
  vi.mocked(deleteConversation).mockClear();
});

describe("Pace routes on a locked workspace", () => {
  it("POST /generate-okrs/stream/token mints nothing", async () => {
    const res = await request(app).post("/api/pulse/generate-okrs/stream/token").send({ conversationId: "conv-1", workspaceId: WS });
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("TRIAL_ENDED");
  });

  it("POST /generate-okrs/stream/token still mints for an open workspace (control)", async () => {
    locked.mockResolvedValue(false);
    const res = await request(app).post("/api/pulse/generate-okrs/stream/token").send({ conversationId: "conv-1", workspaceId: WS });
    expect(res.status).toBe(200);
  });

  it("POST /chat/stream/token mints nothing", async () => {
    const res = await request(app)
      .post("/api/pulse/chat/stream/token")
      .send({ conversationId: "conv-1", workspaceId: WS, lastMessageId: "m-1" });
    expect(res.status).toBe(402);
  });

  it("POST /onboarding with a workspace is refused", async () => {
    const res = await request(app).post("/api/pulse/onboarding").send({ message: "hello", workspaceId: WS });
    expect(res.status).toBe(402);
  });

  it("POST /onboarding still answers a non-member 403, never 402", async () => {
    vi.mocked(getWorkspaceMember).mockResolvedValue(undefined as any);
    const res = await request(app).post("/api/pulse/onboarding").send({ message: "hello", workspaceId: WS });
    expect(res.status).toBe(403);
  });

  // fails_when=leaving workspaceId out of the body skips the lock of the conversation's own workspace (red-team, Codex).
  it("POST /onboarding with only a conversationId of a locked workspace is refused", async () => {
    const res = await request(app).post("/api/pulse/onboarding").send({ message: "hello", conversationId: "22222222-2222-4222-8222-222222222222" });
    expect(res.status).toBe(402);
  });

  it("a removed member's old conversation never shows the lock", async () => {
    vi.mocked(getWorkspaceMember).mockResolvedValue(undefined as any);
    const del = await request(app).delete("/api/pulse/conversations/conv-1");
    expect(del.status).toBe(404);
    expect(deleteConversation).not.toHaveBeenCalled();
    const res = await request(app).post("/api/pulse/onboarding").send({ message: "hello", conversationId: "22222222-2222-4222-8222-222222222222" });
    expect(res.status).toBe(404);
  });

  it("DELETE /conversations/:id deletes nothing", async () => {
    const res = await request(app).delete("/api/pulse/conversations/conv-1");
    expect(res.status).toBe(402);
    expect(deleteConversation).not.toHaveBeenCalled();
  });
});
