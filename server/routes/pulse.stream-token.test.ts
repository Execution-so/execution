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

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u-1", email: "u@x.com", fullName: "U", jobTitle: null, status: "active", isSystemAdmin: false };
    next();
  },
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>("../storage");
  return { ...actual, getPulseConversation: vi.fn() };
});

import { getPulseConversation } from "../storage";
import pulseRouter from "./pulse";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
  return app;
}

describe("POST /api/pulse/generate-okrs/stream/token", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
    delete process.env.PACE_GENERATION_STREAMING;
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1",
    });
  });

  it("returns a token + expiresIn for a valid request", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ conversationId: "conv-1", workspaceId: "ws-1" });
    expect(res.status).toBe(200);
    expect(typeof res.body.data.streamToken).toBe("string");
    expect(res.body.data.expiresIn).toBe(60);
  });

  // protects=the stream is the only way a first plan is drafted, so no setting turns it off.
  // fails_when=a server that still carries the retired flag as "false" refuses the token.
  it("mints a token whatever the retired PACE_GENERATION_STREAMING flag says", async () => {
    process.env.PACE_GENERATION_STREAMING = "false";
    const res = await request(makeApp())
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ conversationId: "conv-1", workspaceId: "ws-1" });
    expect(res.status).toBe(200);
    expect(typeof res.body.data.streamToken).toBe("string");
  });

  it("returns 400 when conversationId is missing", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ workspaceId: "ws-1" });
    expect(res.status).toBe(400);
  });

  it("returns 404 when the conversation doesn't exist", async () => {
    (getPulseConversation as any).mockResolvedValue(null);
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ conversationId: "missing", workspaceId: "ws-1" });
    expect(res.status).toBe(404);
  });

  // A conversation of another person or another workspace answers exactly as a missing one (CLAUDE.md
  // pitfall 23). fails_when=either answers 403, which says the conversation exists.
  it("returns 404, as for a missing one, when the user doesn't own the conversation", async () => {
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "different-user", workspaceId: "ws-1",
    });
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ conversationId: "conv-1", workspaceId: "ws-1" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Conversation not found" });
  });

  it("returns 404, as for a missing one, when workspaceId in body doesn't match conversation", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/pulse/generate-okrs/stream/token")
      .send({ conversationId: "conv-1", workspaceId: "different-ws" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Conversation not found" });
  });
});
