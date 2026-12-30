import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";

// Set env vars before any module is imported (hoisted to top of file execution)
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: class MockAnthropic {
      constructor(_opts: unknown) {}
    },
  };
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

vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  onboardingLimiter: (_req: any, _res: any, next: any) => next(),
  preWorkspaceOnboardingLimiter: (_req: any, _res: any, next: any) => next(),
  aiRateLimiter: (_req: any, _res: any, next: any) => next(),
  globalRateLimiter: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../storage", async () => {
  const actual = await vi.importActual<typeof import("../storage")>("../storage");
  return {
    ...actual,
    getPulseConversation: vi.fn(),
    getPulseMessages: vi.fn(),
    addPulseMessage: vi.fn(),
    getWorkspaceMember: vi.fn(),
    // What the "Connected tool data" grounding block is read from.
    getWorkspaceIntegrations: vi.fn(),
    getGithubInstallationByWorkspace: vi.fn(),
    getRecentWorkspaceSignals: vi.fn(),
    getIntegrationCatalogRow: vi.fn(),
  };
});

// The trial end lock read: open unless a test says otherwise (no DB read from this suite).
const lockRead = vi.hoisted(() => ({ locked: vi.fn(async (_id: string) => false) }));
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  isWorkspaceIdLocked: (id: string) => lockRead.locked(id),
}));

vi.mock("../lib/pace/strategy-generation-streaming-runner", () => ({
  runStrategyGenerationStreaming: vi.fn(),
}));

// Task 4 regression coverage: the SSE handler resolves a client via
// getModelClient and branches on resolved.provider to pick the streaming
// runner (anthropic) vs. the forced-tool V2 runner (openai-compat). Mock the
// provider seam so each provider value is independently testable, and mock
// V2 so its call/non-call can be asserted without touching the real runner.
vi.mock("../lib/ai/provider", () => ({
  getModelClient: vi.fn(),
  isAiConfigured: vi.fn(async () => true),
}));

vi.mock("../lib/pace/strategy-generation-runner", () => ({
  runStrategyGenerationV2: vi.fn(),
  getStrategyGenerationFallbackData: vi.fn(),
}));

vi.mock("../lib/onboarding/persist-strategy", () => ({
  persistOnboardingStrategy: vi.fn(),
}));

vi.mock("../lib/billing/token-tracker", () => ({
  consumeTokens: vi.fn(),
  checkTokenBudget: vi.fn().mockResolvedValue({ ok: true }),
}));

import {
  getPulseConversation,
  getPulseMessages,
  getWorkspaceMember,
  getWorkspaceIntegrations,
  getGithubInstallationByWorkspace,
  getRecentWorkspaceSignals,
  getIntegrationCatalogRow,
} from "../storage";
import { consumeTokens } from "../lib/billing/token-tracker";
import { runStrategyGenerationStreaming } from "../lib/pace/strategy-generation-streaming-runner";
import { runStrategyGenerationV2 } from "../lib/pace/strategy-generation-runner";
import { getModelClient, isAiConfigured } from "../lib/ai/provider";
import { persistOnboardingStrategy } from "../lib/onboarding/persist-strategy";
import pulseRouter from "./pulse";
// E13: single-use lives in Postgres now; an in-memory stand-in keeps this
// route test off the database while still refusing a second use.
vi.mock("../lib/auth/consumed-jti-store", () => {
  const seen = new Set<string>();
  return {
    consumeJtiOnce: async (jti: string) => (seen.has(jti) ? false : (seen.add(jti), true)),
  };
});
import { mintStreamToken } from "../lib/auth/stream-token";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
  return app;
}

function parseSseFrames(body: string): Array<{ event: string; data: string }> {
  const frames: Array<{ event: string; data: string }> = [];
  for (const block of body.split("\n\n")) {
    if (!block.trim() || block.startsWith(":")) continue;
    const lines = block.split("\n");
    let event = "";
    let data = "";
    for (const line of lines) {
      if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data = line.slice(6);
    }
    if (event) frames.push({ event, data });
  }
  return frames;
}

function ssePromise(req: request.Test): Promise<{ text: string; status: number }> {
  return new Promise((resolve, reject) => {
    req.buffer(true).parse((r: any, cb: any) => {
      let body = "";
      r.on("data", (chunk: any) => { body += chunk; });
      r.on("end", () => cb(null, body));
    }).then((res) => {
      resolve({ text: res.body as unknown as string, status: res.status });
    }).catch(reject);
  });
}

const STREAM_URL = "/api/pulse/generate-okrs/stream";
const mintForConv1 = () =>
  mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" }).token;
const streamWith = (token: string) => ssePromise(request(makeApp()).get(`${STREAM_URL}?token=${token}`));
/** The scopeContext argument the streaming runner was called with. */
const scopeContextArg = () => (runStrategyGenerationStreaming as any).mock.calls[0][7] as string;

describe("GET /api/pulse/generate-okrs/stream", () => {
  const origConnectReading = process.env.ONBOARDING_CONNECT_READING_ENABLED;

  afterEach(() => {
    if (origConnectReading === undefined) delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
    else process.env.ONBOARDING_CONNECT_READING_ENABLED = origConnectReading;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
    delete process.env.PACE_GENERATION_STREAMING;
    delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
    // Grounding reads default to "nothing connected": an empty block.
    (getWorkspaceIntegrations as any).mockResolvedValue([]);
    (getGithubInstallationByWorkspace as any).mockResolvedValue(undefined);
    (getRecentWorkspaceSignals as any).mockResolvedValue([]);
    (getIntegrationCatalogRow as any).mockResolvedValue(null);
    (getPulseConversation as any).mockResolvedValue({
      id: "conv-1", userId: "u-1", workspaceId: "ws-1",
    });
    (getPulseMessages as any).mockResolvedValue([
      { role: "assistant", content: "Welcome" },
      { role: "user", content: "Hi" },
    ]);
    (getWorkspaceMember as any).mockResolvedValue({ userId: "u-1", workspaceId: "ws-1", role: "owner" });
    // Default: anthropic provider, matching pre-Task-4 behavior - existing
    // tests below assert the streaming-runner path and never touch V2.
    (getModelClient as any).mockResolvedValue({
      client: { messages: { create: vi.fn() } },
      modelId: "test-engine-model",
      provider: "anthropic",
    });
    (runStrategyGenerationStreaming as any).mockImplementation(
      async (_a: any, _m: any, _ps: any, _pe: any, emitter: any) => {
        emitter.thinking("Reading the user's stage carefully. ");
        return {
          data: { objectives: [], initiatives: [], focusArea: "Growth", insight: "OK" },
          isFallback: false,
        };
      },
    );
    (persistOnboardingStrategy as any).mockResolvedValue({
      plan: { id: "plan-1", name: "12-Month Strategy" },
      draftSummary: { planId: "plan-1", planName: "12-Month Strategy", focusArea: "Growth", insight: "OK", objectives: [], initiatives: [], timePeriodStart: "", timePeriodEnd: "", createdAt: "" },
    });
  });

  it("returns 401 when stream-token is missing", async () => {
    const app = makeApp();
    const res = await request(app).get("/api/pulse/generate-okrs/stream");
    expect(res.status).toBe(401);
  });

  it("returns 401 when stream-token is invalid", async () => {
    const app = makeApp();
    const res = await request(app).get("/api/pulse/generate-okrs/stream?token=garbage");
    expect(res.status).toBe(401);
  });

  it("emits connected → thinking → complete on happy path", async () => {
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const frames = parseSseFrames(res.text);
    const events = frames.map((f) => f.event);
    expect(events[0]).toBe("connected");
    expect(events).toContain("thinking");
    expect(events[events.length - 1]).toBe("complete");
  });

  it("complete event includes draft + isFallback", async () => {
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const frames = parseSseFrames(res.text);
    const completeFrame = frames.find((f) => f.event === "complete")!;
    const data = JSON.parse(completeFrame.data);
    expect(data.draft).toBeDefined();
    expect(data.draft.planId).toBe("plan-1");
    expect(data.isFallback).toBe(false);
  });

  it("emits drafting event when streaming runner reports validation recovery", async () => {
    (runStrategyGenerationStreaming as any).mockImplementation(
      async (_a: any, _m: any, _ps: any, _pe: any, emitter: any) => {
        emitter.thinking("Initial thoughts. ");
        emitter.drafting();
        return { data: { objectives: [], initiatives: [], focusArea: "Growth", insight: "" }, isFallback: false };
      },
    );
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const frames = parseSseFrames(res.text);
    expect(frames.map((f) => f.event)).toContain("drafting");
  });

  // fails_when=a server with no AI key reports a generic failure, or drafts and saves anything
  it("emits ai_not_configured and saves nothing when no AI key is configured", async () => {
    (isAiConfigured as any).mockResolvedValueOnce(false);
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const res = await ssePromise(request(makeApp()).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const errorFrame = parseSseFrames(res.text).find((f) => f.event === "error")!;
    expect(JSON.parse(errorFrame.data).code).toBe("ai_not_configured");
    // The draft is written with the engine, so that is the model the gate asks about.
    expect(isAiConfigured).toHaveBeenLastCalledWith("ws-1", "engine");
    expect(runStrategyGenerationStreaming).not.toHaveBeenCalled();
    expect(persistOnboardingStrategy).not.toHaveBeenCalled();
  });

  it("emits error event when persist throws", async () => {
    (persistOnboardingStrategy as any).mockRejectedValue(new Error("DB write failed"));
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const frames = parseSseFrames(res.text);
    const errorFrame = frames.find((f) => f.event === "error");
    expect(errorFrame).toBeDefined();
  });

  // protects=someone removed from the workspace, whose onboarding conversation row is still theirs,
  // gets no draft. fails_when=membership is read after the model call (the draft's tokens are spent
  // on the workspace's budget first), or a missing member falls through to a default role.
  it("emits not_a_member before any model call, spends no tokens and saves nothing", async () => {
    (getWorkspaceMember as any).mockResolvedValue(null);
    const res = await streamWith(mintForConv1());
    const frames = parseSseFrames(res.text);
    expect(frames.map((f) => f.event)).toEqual(["connected", "error"]);
    expect(JSON.parse(frames[1].data).code).toBe("not_a_member");
    expect(getModelClient).not.toHaveBeenCalled();
    expect(runStrategyGenerationStreaming).not.toHaveBeenCalled();
    expect(runStrategyGenerationV2).not.toHaveBeenCalled();
    expect(consumeTokens).not.toHaveBeenCalled();
    expect(persistOnboardingStrategy).not.toHaveBeenCalled();
  });

  // protects=the token alone opens nothing: the conversation is read again when the stream opens, and
  // another person's or another workspace's answers exactly as a missing one (CLAUDE.md pitfall 23).
  // fails_when=a token for a conversation that is now another person's, another workspace's or
  // deleted still drafts, or any of them answers 403, which says the conversation exists.
  it.each([
    ["another person's", { id: "conv-1", userId: "someone-else", workspaceId: "ws-1" }],
    ["another workspace's", { id: "conv-1", userId: "u-1", workspaceId: "other-ws" }],
    ["gone", null],
  ])("answers 404 and drafts nothing when the conversation is %s", async (_what, conversation) => {
    (getPulseConversation as any).mockResolvedValue(conversation);
    const res = await request(makeApp()).get(`${STREAM_URL}?token=${mintForConv1()}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Conversation not found" });
    expect(runStrategyGenerationStreaming).not.toHaveBeenCalled();
    expect(persistOnboardingStrategy).not.toHaveBeenCalled();
  });

  // protects=the stream is the only way a first plan is drafted, so no setting turns it off.
  it("streams whatever the retired PACE_GENERATION_STREAMING flag says", async () => {
    process.env.PACE_GENERATION_STREAMING = "false";
    const res = await streamWith(mintForConv1());
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events[0]).toBe("connected");
    expect(events[events.length - 1]).toBe("complete");
  });

  // protects=the first plan covers the twelve months from today, and what is saved covers the same
  // window the model was told about. fails_when=the window is a calendar year, or the two differ.
  it("drafts and saves over one rolling twelve month window from now", async () => {
    const before = Date.now();
    await streamWith(mintForConv1());
    const after = Date.now();
    const [, , planStart, planEnd] = (runStrategyGenerationStreaming as any).mock.calls[0] as [unknown, unknown, Date, Date];
    expect(planStart.getTime()).toBeGreaterThanOrEqual(before);
    expect(planStart.getTime()).toBeLessThanOrEqual(after);
    expect(planEnd.getTime() - planStart.getTime()).toBe(365 * 24 * 60 * 60 * 1000);
    const saved = (persistOnboardingStrategy as any).mock.calls[0][0];
    expect(saved.planStart).toBe(planStart);
    expect(saved.planEnd).toBe(planEnd);
  });

  // protects=someone who told the interview they plan by the quarter gets a three month plan, and
  // what is saved covers the same window the model was told about. fails_when=the cadence answer
  // is ignored and the plan runs a year, the two windows differ, or 30 November ends in March.
  it("drafts and saves over three months from now when the cadence answer is quarterly", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
    try {
      // Newest first, as getPulseMessages returns them. The interview keeps its
      // answers on the assistant turn.
      (getPulseMessages as any).mockResolvedValue([
        { role: "user", content: "That is everything" },
        {
          role: "assistant",
          content: "Got it",
          metadata: { onboardingState: { cadence: "Quarterly OKRs with weekly check-ins" } },
        },
      ]);
      await streamWith(mintForConv1());
    } finally {
      vi.useRealTimers();
    }
    const [, , planStart, planEnd] = (runStrategyGenerationStreaming as any).mock.calls[0] as [unknown, unknown, Date, Date];
    expect(planStart.toISOString()).toBe("2026-11-30T10:00:00.000Z");
    expect(planEnd.toISOString()).toBe("2027-02-28T10:00:00.000Z");
    const saved = (persistOnboardingStrategy as any).mock.calls[0][0];
    expect(saved.planStart).toBe(planStart);
    expect(saved.planEnd).toBe(planEnd);
  });

  // protects=the review screen says when the draft is the stock fallback and not the model's.
  it("the complete event carries isFallback true when the runner fell back", async () => {
    (runStrategyGenerationStreaming as any).mockResolvedValue({
      data: { objectives: [], initiatives: [], focusArea: "", insight: "" },
      isFallback: true,
    });
    const res = await streamWith(mintForConv1());
    const complete = parseSseFrames(res.text).find((f) => f.event === "complete")!;
    expect(JSON.parse(complete.data).isFallback).toBe(true);
  });

  // The "Connected tool data" block: what the connected tools read during onboarding, handed to the
  // model beside the conversation. An enrichment, so it fails open (PR #90).
  describe("grounding from connected tools", () => {
    const linearRows = () => {
      (getWorkspaceIntegrations as any).mockResolvedValue([{ integrationType: "linear", status: "active" }]);
      (getRecentWorkspaceSignals as any).mockResolvedValue([
        { source: "linear", signalKey: "onboarding_linear_issues", value: 1204, dimensions: { label: "issues" } },
      ]);
      (getIntegrationCatalogRow as any).mockResolvedValue({ displayName: "Linear" });
    };

    it("hands the model the block when today's onboarding rows exist", async () => {
      process.env.ONBOARDING_CONNECT_READING_ENABLED = "true";
      linearRows();
      await streamWith(mintForConv1());
      expect(scopeContextArg()).toContain("## Connected tool data");
      expect(scopeContextArg()).toContain("Linear");
    });

    // fails_when=a signals read that throws takes the draft down with it.
    it("fails open: a read that throws leaves the block out and the draft still arrives", async () => {
      process.env.ONBOARDING_CONNECT_READING_ENABLED = "true";
      linearRows();
      (getRecentWorkspaceSignals as any).mockRejectedValue(new Error("signals table down"));
      const res = await streamWith(mintForConv1());
      expect(scopeContextArg()).not.toContain("## Connected tool data");
      expect(parseSseFrames(res.text).map((f) => f.event)).toContain("complete");
    });

    it("leaves the block out when connect and reading is off, rows or not", async () => {
      process.env.ONBOARDING_CONNECT_READING_ENABLED = "false";
      linearRows();
      await streamWith(mintForConv1());
      expect(scopeContextArg()).not.toContain("## Connected tool data");
      expect(getRecentWorkspaceSignals).not.toHaveBeenCalled();
    });
  });

  it.each(["admin", "editor", "viewer"])(
    "emits not_owner for a %s before any model call, spends no tokens and saves nothing",
    async (role) => {
      (getWorkspaceMember as any).mockResolvedValue({ userId: "u-1", workspaceId: "ws-1", role });
      const frames = parseSseFrames((await streamWith(mintForConv1())).text);
      expect(frames.map((f) => f.event)).toEqual(["connected", "error"]);
      expect(JSON.parse(frames[1].data).code).toBe("not_owner");
      expect(getModelClient).not.toHaveBeenCalled();
      expect(runStrategyGenerationStreaming).not.toHaveBeenCalled();
      expect(consumeTokens).not.toHaveBeenCalled();
      expect(persistOnboardingStrategy).not.toHaveBeenCalled();
    },
  );

  // protects=a stream token minted before the trial ended does not outlive the lock (D7);
  // fails_when=the GET stream reads membership but not the lock, so a draft runs on a locked workspace.
  it("emits trial_ended for a locked workspace before any model call", async () => {
    lockRead.locked.mockResolvedValueOnce(true);
    const frames = parseSseFrames((await streamWith(mintForConv1())).text);
    expect(frames.map((f) => f.event)).toEqual(["connected", "error"]);
    expect(JSON.parse(frames[1].data).code).toBe("trial_ended");
    expect(getModelClient).not.toHaveBeenCalled();
    expect(consumeTokens).not.toHaveBeenCalled();
  });

  it("passes the owner's real role to persistOnboardingStrategy", async () => {
    await streamWith(mintForConv1());
    expect((persistOnboardingStrategy as any).mock.calls[0][0].workspaceRole).toBe("owner");
  });

  it("rejects re-use of the same token (single-use)", async () => {
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
    const second = await request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`);
    expect(second.status).toBe(401);
  });

  // Task 4 regression gate: a wrong resolved.provider check here would
  // silently downgrade every SaaS OKR generation to the non-thinking V2
  // fallback (or worse, feed a non-Anthropic client into the Anthropic-only
  // streaming call) - no error, no crash, just quietly worse strategy output.
  describe("model-provider branch (Task 4 seam)", () => {
    it("anthropic provider uses the streaming runner; V2 is not called directly by the route", async () => {
      (getModelClient as any).mockResolvedValueOnce({
        client: { messages: { create: vi.fn() } },
        modelId: "engine-model-anthropic",
        provider: "anthropic",
      });

      const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
      const app = makeApp();
      const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
      const frames = parseSseFrames(res.text);

      expect(runStrategyGenerationStreaming).toHaveBeenCalledTimes(1);
      expect(runStrategyGenerationV2).not.toHaveBeenCalled();
      // The default streaming mock (set in the outer beforeEach) never calls
      // emitter.drafting() on the happy path, so no "drafting" frame should
      // appear for the anthropic branch.
      expect(frames.map((f) => f.event)).not.toContain("drafting");
    });

    it("openai-compat provider routes to V2 and emits drafting before the call; streaming is not used", async () => {
      (getModelClient as any).mockResolvedValueOnce({
        client: { messages: { create: vi.fn() } },
        modelId: "engine-model-compat",
        provider: "openai-compat",
      });
      (runStrategyGenerationV2 as any).mockResolvedValue({
        data: { objectives: [], initiatives: [], focusArea: "Growth", insight: "OK" },
        isFallback: false,
      });

      const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
      const app = makeApp();
      const res = await ssePromise(request(app).get(`/api/pulse/generate-okrs/stream?token=${token}`));
      const frames = parseSseFrames(res.text);
      const events = frames.map((f) => f.event);

      expect(runStrategyGenerationV2).toHaveBeenCalledTimes(1);
      expect(runStrategyGenerationStreaming).not.toHaveBeenCalled();
      // "drafting" must reach the client BEFORE the (silent, non-streaming) V2
      // call resolves - otherwise an openai-compat workspace stares at a dead
      // stream for the whole request. Route code emits it synchronously before
      // awaiting runStrategyGenerationV2, so frame order pins the contract.
      expect(events).toEqual(["connected", "drafting", "complete"]);
    });
  });
});

// protects=every gate in front of a model call asks about the model that call uses. The interview runs
// on the engine; fails_when=it asks about the interface, so a policy that names no engine model passes
// the gate and fails at the call. (The draft stream's own gate is pinned above.)
describe("the model the interview gate asks about", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getPulseConversation as any).mockResolvedValue({ id: "conv-1", userId: "u-1", workspaceId: "ws-1" });
    (getPulseMessages as any).mockResolvedValue([{ role: "user", content: "Hi" }]);
    (getWorkspaceMember as any).mockResolvedValue({ userId: "u-1", workspaceId: "ws-1", role: "owner" });
  });

  it("the onboarding interview asks about the engine", async () => {
    (isAiConfigured as any).mockResolvedValueOnce(false);
    const res = await request(makeApp()).post("/api/pulse/onboarding").send({ message: "We sell to dentists" });
    expect(res.status).toBe(503);
    expect(isAiConfigured).toHaveBeenLastCalledWith(undefined, "engine");
  });
});

// protects=a first plan is drafted one way. The non-streaming route took the same conversation and
// saved template goals when the model failed; fails_when=it comes back.
describe("POST /api/pulse/generate-okrs", () => {
  it("is gone: 404, and nothing is drafted or saved", async () => {
    vi.clearAllMocks();
    (getPulseConversation as any).mockResolvedValue({ id: "conv-1", userId: "u-1", workspaceId: "ws-1" });
    (getWorkspaceMember as any).mockResolvedValue({ userId: "u-1", workspaceId: "ws-1", role: "owner" });
    const res = await request(makeApp()).post("/api/pulse/generate-okrs").send({ conversationId: "conv-1", workspaceId: "ws-1" });
    expect(res.status).toBe(404);
    expect(runStrategyGenerationV2).not.toHaveBeenCalled();
    expect(persistOnboardingStrategy).not.toHaveBeenCalled();
  });
});
