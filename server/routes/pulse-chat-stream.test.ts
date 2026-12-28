/**
 * Tests for GET /api/pulse/chat/stream — the live workflow execution SSE endpoint.
 *
 * Task 10 of Pace Bucket 2 v1. Covers 15 scenarios spanning token verification,
 * single-use, ownership, A2 (token-only conversationId), scripted workflow event
 * ordering, hitCap, total_duration_ms in payload, mid-stream anthropic error,
 * X1 pace-enabled re-check, X2 assistant persistence, X3 membership re-check,
 * X4 room access, X10 idempotent re-mint, X11 AbortController on req.close,
 * X18 lastMessageId divergence.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isCloud } from "../test-support/edition";
// T6: getModelClient() now does a discrete pooled read for the per-workspace
// BYOK key. This suite does not exercise BYOK, so return the neutral config
// (no policy, no workspace key) and let the factory use the env key.
vi.mock("../lib/ai/policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async () => ({ policy: null, byokProviderKey: null })),
  writeWorkspaceModelKey: vi.fn(async () => {}),
}));

vi.mock("../lib/ai/provider", async () => {
  const actual = await vi.importActual<typeof import("../lib/ai/provider")>("../lib/ai/provider");
  return { ...actual, getModelClient: vi.fn(actual.getModelClient) };
});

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
  class MockAnthropic {
    constructor(_opts: unknown) {}
  }
  // Surface APIUserAbortError so tool-loop's import resolves
  class APIUserAbortError extends Error {
    constructor(msg = "aborted") {
      super(msg);
      this.name = "APIUserAbortError";
    }
  }
  return { default: MockAnthropic, APIUserAbortError };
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
    getWorkspaceMember: vi.fn(),
    getWorkspace: vi.fn(),
    addPulseMessage: vi.fn(),
    trackAIUsage: vi.fn(),
    setAgentActionsMessageId: vi.fn(),
    // Bucket 2 v1 follow-up: SSE route now calls the same system-prompt
    // assembler as POST /chat, which needs workspace context, integrations,
    // and optionally room context. Stub the new dependencies so tests stay
    // focused on the SSE wiring contract (not real DB shape).
    getWorkspaceIntegrations: vi.fn(async () => []),
    getStrategyRoom: vi.fn(async () => null),
    getRoomParticipants: vi.fn(async () => []),
    getUser: vi.fn(async () => ({
      id: "u-1",
      fullName: "Test User",
      jobTitle: null,
    })),
  };
});

// `buildWorkspaceContext` lives in pulse.ts and pulls workspace + plans +
// teams + documents — none of which exist under the SSE test fixtures.
// Stub it to a minimal valid shape so `assembleSystemPrompt` produces a
// real string but the test doesn't need a full DB.
vi.mock("./pulse", async () => {
  return {
    // pulse.ts also default-exports the router, but pulse-chat-stream.ts
    // only imports `buildWorkspaceContext` from it, so the rest is stubbed.
    buildWorkspaceContext: vi.fn(async () => ({
      workspace: { name: "Test Workspace" },
      userRole: "editor",
      okrSummary: "No OKRs created yet",
      workspaceTeams: [],
      userTeams: [],
      healthMetrics: {
        totalOKRs: 0,
        rottingOKRs: 0,
        atRiskKRs: 0,
        onTrackKRs: 0,
        totalInitiatives: 0,
        blockedInitiatives: 0,
        delayedInitiatives: 0,
        healthScore: 100,
      },
      krReferenceList: [],
      activePlansSummary: "No active plans",
      planReferenceList: [],
      documentContext: {
        companyInsights: "No company-level documents processed.",
        teamInsights: "No team-level documents processed.",
        recentUploads: "",
      },
    })),
  };
});

vi.mock("../lib/billing/token-tracker", async () => {
  const actual = await vi.importActual<typeof import("../lib/billing/token-tracker")>(
    "../lib/billing/token-tracker",
  );
  return {
    ...actual,
    checkTokenBudget: vi.fn(async () => ({
      allowed: true,
      used: 0,
      budget: 50000,
      usagePercent: 0,
      tier: "pro",
      isTrialing: false,
    })),
    consumeTokens: vi.fn(async () => ({
      weightedTokens: 15,
      budgetCheck: { allowed: true, used: 15, budget: 50000, usagePercent: 0, tier: "pro", isTrialing: false },
    })),
  };
});

vi.mock("../lib/pace/citation-parser", () => ({
  extractCitationsFromFinalText: vi.fn((text: string) => ({
    cleanedText: text.replace(/<pace-citations>[\s\S]*?<\/pace-citations>/g, "").trimEnd(),
    parsedCitations: [],
  })),
}));

vi.mock("../lib/pace/citation-evidence-extractor", () => ({
  extractCitationEvidenceFromToolCalls: vi.fn(() => new Map()),
}));

vi.mock("../lib/pace/citation-validator", () => ({
  validateCitations: vi.fn(async () => ({ validated: [], dropped: [] })),
}));

vi.mock("../lib/pace/should-run-verifier", () => ({
  shouldRunVerifier: vi.fn(() => false),
}));

vi.mock("../lib/pace/sub-agents/synthesis-verifier", () => ({
  dispatchSynthesisVerifier: vi.fn(async () => ({
    grounded: true,
    issues: [],
    confidence: 0.9,
    latency_ms: 50,
  })),
}));

vi.mock("../lib/pace/sub-agents/summarize-evidence", () => ({
  summarizeEvidence: vi.fn(() => "summary"),
}));

vi.mock("../db", () => ({
  db: {
    insert: vi.fn(() => ({
      values: vi.fn(() => Promise.resolve()),
    })),
  },
}));

vi.mock("../lib/pulse-conversation-access", () => ({
  assertConversationAccess: vi.fn(),
}));

vi.mock("../lib/pace/tool-loop", () => ({
  runToolLoop: vi.fn(),
}));

vi.mock("../middleware/rate-limit", () => ({
  clientIp: (req: any) => req.ip,
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  paceLimiter: (_req: any, _res: any, next: any) => next(),
  aiRateLimiter: (_req: any, _res: any, next: any) => next(),
  globalRateLimiter: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: req.headers["x-test-user-id"] ?? "u-1" };
    next();
  },
  requireWorkspace: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireOwner: (_req: any, _res: any, next: any) => next(),
  refuseLocked: (res: any) => res.status(402).json({ success: false, code: "TRIAL_ENDED", error: "trial ended" }),
}));

const lockState = vi.hoisted(() => ({ locked: false }));
vi.mock("../lib/billing/trial-manager", async (orig) => ({
  ...(await orig<typeof import("../lib/billing/trial-manager")>()),
  isWorkspaceIdLocked: async () => lockState.locked,
}));

vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

import paceChatStreamRouter from "./pulse-chat-stream";
import { PRIVATE_HISTORY_ROWS, TURN_READ_ROWS } from "../lib/pace/chat-turn-policy";
import {
  getPulseConversation,
  getUser,
  getPulseMessages,
  getWorkspaceIntegrations,
  getWorkspaceMember,
  getWorkspace,
  addPulseMessage,
  trackAIUsage,
  setAgentActionsMessageId,
} from "../storage";
// E13: single-use lives in Postgres now; an in-memory stand-in keeps this
// route test off the database while still refusing a second use.
vi.mock("../lib/auth/consumed-jti-store", () => {
  const seen = new Set<string>();
  return {
    consumeJtiOnce: async (jti: string) => (seen.has(jti) ? false : (seen.add(jti), true)),
  };
});
import { mintStreamToken } from "../lib/auth/stream-token";
import { assertConversationAccess } from "../lib/pulse-conversation-access";
import { runToolLoop } from "../lib/pace/tool-loop";
import { consumeTokens } from "../lib/billing/token-tracker";
import { extractCitationsFromFinalText } from "../lib/pace/citation-parser";
import { validateCitations } from "../lib/pace/citation-validator";
import { shouldRunVerifier } from "../lib/pace/should-run-verifier";
import { dispatchSynthesisVerifier } from "../lib/pace/sub-agents/synthesis-verifier";
import { db } from "../db";
import { getModelClient } from "../lib/ai/provider";
import { AI_MODELS } from "../lib/ai-models";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", paceChatStreamRouter);
  return app;
}

// Parse the raw SSE body into { event, data } frames.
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

// Drain an SSE response into the raw text. supertest doesn't natively
// understand text/event-stream so we install a parser.
function ssePromise(req: request.Test): Promise<{ text: string; status: number }> {
  return new Promise((resolve, reject) => {
    req
      .buffer(true)
      .parse((r: any, cb: any) => {
        let body = "";
        r.on("data", (chunk: any) => {
          body += chunk;
        });
        r.on("end", () => cb(null, body));
      })
      .then((res) => {
        resolve({ text: res.body as unknown as string, status: res.status });
      })
      .catch(reject);
    // supertest .then resolves even on non-200 (since we set parser), but
    // when status >= 400 we want the JSON body, not SSE. The parse above
    // catches both — JSON 401s drain into the text field as their JSON body.
  });
}

// Helper that registers the default runToolLoop behavior — used by tests that
// expect a clean happy path (just returns a finalText).
function setHappyLoop(overrides: Partial<Record<string, unknown>> = {}) {
  (runToolLoop as any).mockImplementation(async () => ({
    finalText: "Done.",
    toolCallsExecuted: [],
    inputTokens: 10,
    outputTokens: 5,
    iterations: 1,
    stopReason: "end_turn",
    hitIterationCap: false,
    timedOut: false,
    totalDurationMs: 500,
    ...overrides,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";

  // Default happy mocks — individual tests override as needed.
  (getPulseConversation as any).mockResolvedValue({
    id: "conv-1",
    userId: "u-1",
    workspaceId: "ws-1",
    strategyRoomId: null,
  });
  (getPulseMessages as any).mockResolvedValue([
    // DESC order, msg-1 is the latest
    { id: "msg-1", role: "user", content: "Hi", conversationId: "conv-1" },
  ]);
  (getWorkspaceMember as any).mockResolvedValue({
    userId: "u-1",
    workspaceId: "ws-1",
    role: "owner",
  });
  (getWorkspace as any).mockResolvedValue({
    id: "ws-1",
    name: "Test WS",
    paceEnabled: true,
    subscriptionTier: "pro",
  });
  (addPulseMessage as any).mockResolvedValue({ id: "asst-1" });
  (trackAIUsage as any).mockResolvedValue(undefined);
  (assertConversationAccess as any).mockResolvedValue({
    ok: true,
    conversation: {
      id: "conv-1",
      userId: "u-1",
      workspaceId: "ws-1",
      strategyRoomId: null,
    },
  });
  // ch.2 defaults: no citations, verifier skipped, consumeTokens ok
  (extractCitationsFromFinalText as any).mockImplementation((text: string) => ({
    cleanedText: text,
    parsedCitations: [],
  }));
  (validateCitations as any).mockResolvedValue({ validated: [], dropped: [] });
  (shouldRunVerifier as any).mockReturnValue(false);
  (dispatchSynthesisVerifier as any).mockResolvedValue({
    grounded: true, issues: [], confidence: 0.9, latency_ms: 50,
  });
  (db as any).insert = vi.fn(() => ({ values: vi.fn(() => Promise.resolve()) }));
  setHappyLoop();
});

describe("GET /api/pulse/chat/stream — auth + access", () => {
  it("1. returns 401 on missing/expired/invalid token", async () => {
    const app = makeApp();
    const a = await request(app).get("/api/pulse/chat/stream");
    expect(a.status).toBe(401);
    const b = await request(app).get("/api/pulse/chat/stream?token=garbage");
    expect(b.status).toBe(401);
    // malformed JWT-looking value
    const c = await request(app).get("/api/pulse/chat/stream?token=aaa.bbb.ccc");
    expect(c.status).toBe(401);
  });

  it("2. rejects token replay (single-use)", async () => {
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const first = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    expect(first.status).toBe(200);
    const second = await request(app).get(`/api/pulse/chat/stream?token=${token}`);
    expect(second.status).toBe(401);
  });

  it("3. returns 404, without the reason, when conversation/workspace mismatch", async () => {
    (assertConversationAccess as any).mockResolvedValue({
      ok: false,
      reason: "workspace mismatch",
    });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await request(app).get(`/api/pulse/chat/stream?token=${token}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: "Conversation not found" });
  });

  it("4. (A2) ignores query-string conversationId — uses token claims", async () => {
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    await ssePromise(
      request(app).get(
        `/api/pulse/chat/stream?token=${token}&conversationId=DIFFERENT`,
      ),
    );
    // Verify the access helper was called with the token's claim, not the query string.
    const accessCall = (assertConversationAccess as any).mock.calls[0][0];
    expect(accessCall.conversationId).toBe("conv-1");
    expect(accessCall.conversationId).not.toBe("DIFFERENT");
  });
});

describe("GET /api/pulse/chat/stream — workflow execution", () => {
  it("uses the current question for tracker lookups and leaves the conversation text alone", async () => {
    const question = "Who owns WEB-37?";
    (getWorkspaceIntegrations as any).mockResolvedValueOnce([{ integrationType: "linear", status: "active" }]);
    (getPulseMessages as any).mockResolvedValueOnce([
      { id: "msg-1", role: "user", content: question, conversationId: "conv-1" },
      { id: "msg-0", role: "assistant", content: "Another key was WEB-12.", conversationId: "conv-1" },
    ]);
    const { token } = mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
      lastMessageId: "msg-1", purpose: "pace-chat-stream",
    });
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    const turn = vi.mocked(runToolLoop).mock.calls[0][0];
    expect(turn.system).toContain('list_tasks({"key":"WEB-37"})');
    expect(turn.system).toContain('search_linear_issues({"query":"WEB-37"})');
    expect(turn.system).not.toContain("WEB-12");
    expect(turn.initialMessages.at(-1)?.content).toBe(question);
  });

  it("5. emits scripted workflow events in order", async () => {
    (runToolLoop as any).mockImplementation(async (params: any) => {
      const bus = params.ctx.events;
      bus.onWorkflowPlanned({
        workflowId: "wf-1",
        goal: "Investigate drift",
        steps: [{ id: "step-1", label: "Pull findings" }],
      });
      bus.onStepUpdated({ stepId: "step-1", status: "in_progress" });
      bus.onToolStarted({ name: "get_drift_findings", toolUseId: "tu-1" });
      bus.onToolCompleted({
        name: "get_drift_findings",
        toolUseId: "tu-1",
        durationMs: 12,
        ok: true,
      });
      bus.onStepUpdated({ stepId: "step-1", status: "completed" });
      bus.onProposedAction({
        agentActionId: "aa-1",
        summary: "Slack DM proposed",
        kind: "slack_send_dm",
      });
      return {
        finalText: "Investigated.",
        toolCallsExecuted: [],
        inputTokens: 50,
        outputTokens: 20,
        iterations: 3,
        stopReason: "end_turn",
        hitIterationCap: false,
        timedOut: false,
        totalDurationMs: 1234,
      };
    });

    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toEqual([
      "workflow_planned",
      "step_updated",
      "tool_started",
      "tool_completed",
      "step_updated",
      "proposed_action",
      "assistant_done",
      "stream_complete", // F4: terminal sentinel always fires after assistant_done
    ]);
  });

  it("6. cap hit emits hitCap:true on assistant_done", async () => {
    setHappyLoop({
      hitIterationCap: true,
      iterations: 20,
      stopReason: "end_turn",
    });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    const done = parseSseFrames(res.text).find((f) => f.event === "assistant_done");
    expect(done).toBeDefined();
    const data = JSON.parse(done!.data);
    expect(data.hitCap).toBe(true);
  });

  it("7. (A5) assistant_done carries total_duration_ms; consumeTokens (F5) receives it", async () => {
    setHappyLoop({ totalDurationMs: 1234 });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    const done = parseSseFrames(res.text).find((f) => f.event === "assistant_done");
    expect(done).toBeDefined();
    const data = JSON.parse(done!.data);
    expect(data.total_duration_ms).toBe(1234);
    // F5: SSE path now uses consumeTokens (not bare trackAIUsage) so budget counter is updated.
    expect(consumeTokens).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: 1234 }),
    );
  });

  it("8. emits error event on mid-stream Anthropic failure", async () => {
    (runToolLoop as any).mockRejectedValue(new Error("Anthropic 503"));
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    const err = parseSseFrames(res.text).find((f) => f.event === "error");
    expect(err).toBeDefined();
    const data = JSON.parse(err!.data);
    expect(data.stage).toBe("anthropic");
    expect(data.message).toContain("Anthropic 503");
  });

  // fails_when=a server with no AI key reports an outage the user is told to retry, or runs the turn anyway
  it("8b. emits a not_configured error and runs no turn when no AI key is configured", async () => {
    vi.stubEnv("MY_ANTHROPIC_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    try {
      const { token } = mintStreamToken({
        userId: "u-1",
        workspaceId: "ws-1",
        conversationId: "conv-1",
        lastMessageId: "msg-1",
        purpose: "pace-chat-stream",
      });
      const res = await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
      const err = parseSseFrames(res.text).find((f) => f.event === "error");
      expect(JSON.parse(err!.data).stage).toBe("not_configured");
      expect(runToolLoop).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("GET /api/pulse/chat/stream — codex P1 hardening", () => {
  // protects=a stream token minted just before the trial ended runs no turn (D7);
  // fails_when=the stream GET drops its lock check, so the 60 s token window spends AI and runs write tools.
  it("returns 402 and runs no turn when the workspace is locked", async () => {
    lockState.locked = true;
    try {
      const { token } = mintStreamToken({
        userId: "u-1",
        workspaceId: "ws-1",
        conversationId: "conv-1",
        lastMessageId: "msg-1",
        purpose: "pace-chat-stream",
      });
      const res = await request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`);
      expect(res.status).toBe(402);
      expect(runToolLoop).not.toHaveBeenCalled();
    } finally {
      lockState.locked = false;
    }
  });

  it("9. (X1) returns 403 when workspace pace_enabled is false", async () => {
    (getWorkspace as any).mockResolvedValue({
      id: "ws-1",
      name: "Test",
      paceEnabled: false,
    });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await request(app).get(`/api/pulse/chat/stream?token=${token}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/pace.*not.*enabled|PACE_DISABLED/i);
  });

  it("10. (X2) persists assistant message via addPulseMessage", async () => {
    setHappyLoop({ finalText: "Done." });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));
    expect(addPulseMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        role: "assistant",
        content: "Done.",
      }),
    );
  });

  it("11. (X3) returns 403 when membership re-check fails at stream open", async () => {
    (getWorkspaceMember as any).mockResolvedValue(null);
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await request(app).get(`/api/pulse/chat/stream?token=${token}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/not.*a.*workspace.*member/i);
  });

  it("12. (X4) allows non-creator room conversation via room access", async () => {
    (assertConversationAccess as any).mockResolvedValue({
      ok: true,
      conversation: {
        id: "conv-1",
        userId: "u-creator",
        workspaceId: "ws-1",
        strategyRoomId: "room-1",
      },
    });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${token}`),
    );
    expect(res.status).toBe(200);
    // assistant_done must still emit
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toContain("assistant_done");
  });

  it("13. (X10 smoke) re-mint with same idempotency key accepted on first use", async () => {
    // Plan note: real idempotency contract is tested in Task 9. Here we only
    // verify a freshly-minted token (same claims, new jti) is honored.
    const args = {
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    };
    const a = mintStreamToken(args);
    const b = mintStreamToken(args);
    expect(a.token).not.toBe(b.token); // different jti even with same args at mint level
    const app = makeApp();
    const r1 = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${a.token}`),
    );
    const r2 = await ssePromise(
      request(app).get(`/api/pulse/chat/stream?token=${b.token}`),
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it("14. (X11) AbortController fires on req.close — runToolLoop sees aborted signal", async () => {
    // Spin up an actual http server so the client's socket-close reliably
    // propagates to Express's req.on("close") handler. supertest's in-memory
    // transport doesn't always fire the close event on .abort(), so a real
    // socket roundtrip is the most faithful integration test of the X11 wire.
    const http = await import("node:http");
    let receivedSignal: AbortSignal | undefined;
    let abortDetected = false;
    (runToolLoop as any).mockImplementation(async (params: any) => {
      receivedSignal = params.abortSignal ?? params.ctx.abortSignal;
      // Wait up to 1s for the abort to fire, polling at 20ms.
      for (let i = 0; i < 50; i++) {
        if (receivedSignal?.aborted) {
          abortDetected = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      return {
        finalText: "(aborted)",
        toolCallsExecuted: [],
        inputTokens: 0,
        outputTokens: 0,
        iterations: 0,
        stopReason: "aborted",
        hitIterationCap: false,
        timedOut: false,
        totalDurationMs: 100,
      };
    });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const controller = new AbortController();
      const fetchPromise = fetch(
        `http://127.0.0.1:${port}/api/pulse/chat/stream?token=${token}`,
        { signal: controller.signal },
      ).catch(() => undefined);
      // Give the server enough time to enter runToolLoop, then close the
      // client socket. The handler's req.on("close") fires controller.abort().
      await new Promise((r) => setTimeout(r, 40));
      controller.abort();
      // Wait for the mocked loop to observe the aborted signal (it polls).
      await new Promise((r) => setTimeout(r, 200));
      await fetchPromise;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(receivedSignal).toBeDefined();
    expect(abortDetected).toBe(true);
    expect(receivedSignal!.aborted).toBe(true);
  });

  it("15. (X18) returns 409 when lastMessageId diverges from latest in DB", async () => {
    // getPulseMessages returns DESC order; latest is msg-2, not msg-1.
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-2", role: "user", content: "newer", conversationId: "conv-1" },
      { id: "msg-1", role: "user", content: "older", conversationId: "conv-1" },
    ]);
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    const res = await request(app).get(`/api/pulse/chat/stream?token=${token}`);
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain("conversation_diverged");
  });

  // Pace Bucket 2 v1.1: pageContext propagation. Without the NAVIGATION line
  // in the system prompt, Haiku skips plan_workflow on "investigate this plan"
  // — confirmed by the 2026-05-17 canary on Acme (chat-stream turn
  // had 9 tool calls but zero plan_workflow). This test pins the contract.
  it("16. (v1.1) pageContext from token claims appears in the system prompt's NAVIGATION line", async () => {
    setHappyLoop();
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
      pageContext: {
        page: "Plan Detail",
        section: "OKR Management",
        pathname: "/plans/abc-123",
      },
    });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));
    const systemArg = (runToolLoop as any).mock.calls[0][0].system as string;
    expect(systemArg).toContain("NAVIGATION:");
    expect(systemArg).toContain("Plan Detail");
    expect(systemArg).toContain("OKR Management");
  });

  it("17. (v1.1) tokens minted without pageContext (back-compat) produce no NAVIGATION line", async () => {
    setHappyLoop();
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
      // no pageContext — matches tokens minted before this fix shipped
    });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));
    const systemArg = (runToolLoop as any).mock.calls[0][0].system as string;
    expect(systemArg).not.toContain("NAVIGATION:");
  });

  // Bucket 2 v1.2: pageContext.pathname MUST also be threaded into the tool
  // ctx so `get_current_focus` can resolve "this plan" via route-patterns.ts.
  // Without this, the tool returns `{kind:"none", id:null}` even when the
  // user is on a plan-detail page, the model asks "which plan?" and never
  // reaches plan_workflow. Confirmed empirically by the 2026-05-17 Playwright
  // canary where the JWT had pageContext but get_current_focus still returned
  // kind:none.
  it("18. (v1.2) pageContext.pathname from token claims appears in tool ctx", async () => {
    setHappyLoop();
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
      pageContext: {
        page: "Plan Detail",
        section: "OKR Management",
        pathname: "/plans/abc-123",
      },
    });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));
    const ctxArg = (runToolLoop as any).mock.calls[0][0].ctx;
    expect(ctxArg.pageContext).toEqual({ pathname: "/plans/abc-123" });
  });

  it("19. (v1.2) tool ctx omits pageContext when token has none (back-compat)", async () => {
    setHappyLoop();
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
      // no pageContext
    });
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));
    const ctxArg = (runToolLoop as any).mock.calls[0][0].ctx;
    expect(ctxArg.pageContext).toBeUndefined();
  });
});

describe("ch.2 SSE integration: citations + verifier (T9)", () => {
  function mintToken(overrides: Record<string, unknown> = {}) {
    return mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
      ...overrides,
    });
  }

  it("T9-1. happy path: citations inserted + assistant_done carries messageId", async () => {
    // Tool call returns text with citation footer + evidence
    (extractCitationsFromFinalText as any).mockReturnValue({
      cleanedText: "Analysed your KRs.",
      parsedCitations: [{ ref: 1, row_id: "kr-abc" }],
    });
    (validateCitations as any).mockResolvedValue({
      validated: [{ ref: 1, row_id: "kr-abc", source: "key_results", external_url: null }],
      dropped: [],
    });
    (addPulseMessage as any).mockResolvedValue({ id: "msg-42" });

    const insertValues = vi.fn(() => Promise.resolve());
    (db as any).insert = vi.fn(() => ({ values: insertValues }));

    setHappyLoop({ finalText: 'Analysed your KRs.<pace-citations>[{"ref":1,"row_id":"kr-abc"}]</pace-citations>' });

    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    // db.insert(pulseMessageCitations) should have been called with correct rows
    expect((db as any).insert).toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ messageId: "msg-42", ref: 1, rowId: "kr-abc", source: "key_results" }),
      ]),
    );

    // assistant_done must carry messageId
    const done = parseSseFrames(res.text).find((f) => f.event === "assistant_done");
    expect(done).toBeDefined();
    const data = JSON.parse(done!.data);
    expect(data.messageId).toBe("msg-42");
    expect(data.finalText).toBe("Analysed your KRs.");
  });

  it("T9-2. empty citations array: no insert, no log", async () => {
    (extractCitationsFromFinalText as any).mockReturnValue({
      cleanedText: "Done.",
      parsedCitations: [],
    });
    (addPulseMessage as any).mockResolvedValue({ id: "msg-99" });
    const insertValues = vi.fn(() => Promise.resolve());
    (db as any).insert = vi.fn(() => ({ values: insertValues }));

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    // No insert should occur for empty citations
    expect(insertValues).not.toHaveBeenCalled();
  });

  it("T9-3. malformed footer in finalText: stream completes without 500", async () => {
    // citation-parser gracefully returns empty on malformed JSON — simulate the real behavior
    (extractCitationsFromFinalText as any).mockReturnValue({
      cleanedText: "Done without footer.",
      parsedCitations: [],
    });
    setHappyLoop({ finalText: "Done without footer.<pace-citations>{invalid json}</pace-citations>" });

    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    // Stream must complete successfully (200) with assistant_done present
    expect(res.status).toBe(200);
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toContain("assistant_done");
    expect(events).not.toContain("error");
  });

  it("T9-4. verifier dispatch fires when shouldRunVerifier=true and tier is pro", async () => {
    (shouldRunVerifier as any).mockReturnValue(true);
    (addPulseMessage as any).mockResolvedValue({ id: "msg-v" });
    // Workspace has pro tier (default mock already has subscriptionTier: "pro")

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    expect(dispatchSynthesisVerifier).toHaveBeenCalledWith(
      expect.objectContaining({
        parentMessageId: "msg-v",
        workspaceId: "ws-1",
        userId: "u-1",
      }),
    );
  });

  it("T9-5. verifier skipped for free tier", async () => {
    (shouldRunVerifier as any).mockReturnValue(true);
    // Override workspace to free tier
    (getWorkspace as any).mockResolvedValue({
      id: "ws-1",
      name: "Test WS",
      paceEnabled: true,
      subscriptionTier: "free",
    });

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    expect(dispatchSynthesisVerifier).not.toHaveBeenCalled();
  });

  it("T9-6. verifier 3s timeout: no verdict event; stream_complete still fires", async () => {
    (shouldRunVerifier as any).mockReturnValue(true);
    (addPulseMessage as any).mockResolvedValue({ id: "msg-to" });
    // Dispatcher takes longer than the 3s race timeout
    (dispatchSynthesisVerifier as any).mockImplementation(
      () => new Promise<never>((resolve) => setTimeout(resolve, 5000)),
    );

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).not.toContain("verifier_verdict");
    expect(events).toContain("stream_complete");
  }, 10_000);

  it("T9-7. error in verifier: finally block still closes writer cleanly", async () => {
    (shouldRunVerifier as any).mockReturnValue(true);
    (addPulseMessage as any).mockResolvedValue({ id: "msg-err" });
    (dispatchSynthesisVerifier as any).mockRejectedValue(new Error("verifier boom"));

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    // Stream should complete cleanly — no 500, no dangling connection
    expect(res.status).toBe(200);
    const events = parseSseFrames(res.text).map((f) => f.event);
    // stream_complete and assistant_done must be present; no error from verifier
    expect(events).toContain("assistant_done");
    expect(events).toContain("stream_complete");
  });

  it("T9-8. assistant_done payload includes messageId from addPulseMessage return", async () => {
    (addPulseMessage as any).mockResolvedValue({ id: "msg-42" });
    setHappyLoop({ finalText: "Done." });

    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    const done = parseSseFrames(res.text).find((f) => f.event === "assistant_done");
    expect(done).toBeDefined();
    const data = JSON.parse(done!.data);
    expect(data.messageId).toBe("msg-42");
  });

  it("T9-9. stream_complete event always fires after verifier branch (happy path)", async () => {
    (shouldRunVerifier as any).mockReturnValue(true);
    (addPulseMessage as any).mockResolvedValue({ id: "msg-sc" });
    (dispatchSynthesisVerifier as any).mockResolvedValue({
      grounded: true, issues: [], confidence: 0.95, latency_ms: 30,
    });

    setHappyLoop({ finalText: "Done." });
    const { token } = mintToken();
    const app = makeApp();
    const res = await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toContain("stream_complete");
    // stream_complete must come after assistant_done
    const doneIdx = events.indexOf("assistant_done");
    const completeIdx = events.indexOf("stream_complete");
    expect(completeIdx).toBeGreaterThan(doneIdx);
  });

  it("keeps decision content and failed search details out of usage logs", async () => {
    setHappyLoop({ toolCallsExecuted: [
      { name: "search_decisions", durationMs: 2, input: { topic: "private topic" }, output: { entries: ["private result"] } },
      { name: "capture_decision", durationMs: 4, input: { title: "private title" }, error: "private error" },
    ] });
    const { token } = mintToken();
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect(consumeTokens).toHaveBeenCalledWith(expect.objectContaining({ toolCalls: [
      { name: "search_decisions", durationMs: 2, ok: true },
      { name: "capture_decision", durationMs: 4, ok: false },
    ] }));
  });

  it("T9-10. budget tracking: SSE path uses consumeTokens (F5 fix), not bare trackAIUsage", async () => {
    setHappyLoop({ finalText: "Done.", inputTokens: 20, outputTokens: 8, totalDurationMs: 600 });

    const { token } = mintToken();
    const app = makeApp();
    await ssePromise(request(app).get(`/api/pulse/chat/stream?token=${token}`));

    // consumeTokens must be called with the expected payload
    expect(consumeTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        userId: "u-1",
        model: "interface",
        requestType: "chat-stream",
        promptTokens: 20,
        completionTokens: 8,
        totalDurationMs: 600,
      }),
    );

    // The old direct trackAIUsage must NOT be called from the SSE handler
    // (it's still called internally by consumeTokens, but not directly by the route)
    expect(trackAIUsage).not.toHaveBeenCalledWith(
      expect.objectContaining({ requestType: "chat-stream" }),
    );
  });
});

describe("card-bridge: link proposed actions to the persisted message", () => {
  it("links this turn's proposed action ids to the persisted assistant message", async () => {
    (addPulseMessage as any).mockResolvedValue({ id: "asst-link-1" });
    (setAgentActionsMessageId as any).mockResolvedValue(undefined);
    (runToolLoop as any).mockResolvedValue({
      finalText: "Proposed a Notion page.",
      toolCallsExecuted: [
        { name: "notion_create_notion_page", input: {}, durationMs: 5,
          output: { status: "proposed", agentActionId: "aa-77", summary: "Create in notion: title=Hi" } },
      ],
      inputTokens: 10, outputTokens: 5, iterations: 1,
      stopReason: "end_turn", hitIterationCap: false, timedOut: false, totalDurationMs: 100,
    });
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1", lastMessageId: "msg-1", purpose: "pace-chat-stream" });
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect(setAgentActionsMessageId as any).toHaveBeenCalledWith(["aa-77"], "asst-link-1");
  });

  it("does not link when no proposed action was produced this turn", async () => {
    (addPulseMessage as any).mockResolvedValue({ id: "asst-link-2" });
    (setAgentActionsMessageId as any).mockResolvedValue(undefined);
    setHappyLoop({ finalText: "Just a read." }); // toolCallsExecuted: []
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1", lastMessageId: "msg-1", purpose: "pace-chat-stream" });
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect(setAgentActionsMessageId as any).not.toHaveBeenCalled();
  });

  it("a failed link still emits assistant_done + stream_complete (best-effort)", async () => {
    (addPulseMessage as any).mockResolvedValue({ id: "asst-link-3" });
    (setAgentActionsMessageId as any).mockRejectedValueOnce(new Error("db down"));
    (runToolLoop as any).mockResolvedValue({
      finalText: "Proposed.",
      toolCallsExecuted: [
        { name: "notion_create_notion_page", input: {}, durationMs: 5,
          output: { status: "proposed", agentActionId: "aa-88", summary: "x" } },
      ],
      inputTokens: 10, outputTokens: 5, iterations: 1,
      stopReason: "end_turn", hitIterationCap: false, timedOut: false, totalDurationMs: 100,
    });
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1", lastMessageId: "msg-1", purpose: "pace-chat-stream" });
    const res = await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toContain("assistant_done");
    expect(events).toContain("stream_complete");
    expect(setAgentActionsMessageId as any).toHaveBeenCalledWith(["aa-88"], "asst-link-3");
  });
});

// H12 (docs/code-review-2026-07-07.md): the 60 s membership re-check interval
// started before the try/finally that clears it. A rejection in the setup
// between them (context build, dynamic tools, room fetch) escaped after the
// headers were flushed and the interval polled getWorkspaceMember for the
// process lifetime, one more per failed stream.
describe("H12 setup failure clears the membership re-check interval", () => {
  it("clears every interval started during a request whose setup throws", async () => {
    const setSpy = vi.spyOn(globalThis, "setInterval");
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    (getUser as any).mockRejectedValueOnce(new Error("boom during setup"));
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    const app = makeApp();
    await request(app).get(`/api/pulse/chat/stream?token=${token}`).catch(() => undefined);

    const started = setSpy.mock.results.map((r) => r.value);
    const cleared = clearSpy.mock.calls.map((c) => c[0]);
    setSpy.mockRestore();
    clearSpy.mockRestore();
    expect(started.length).toBeGreaterThan(0);
    for (const id of started) expect(cleared).toContain(id);
  }, 20_000);
});

describe("F4 PR B: model routing on the stream route", () => {
  const mint = () =>
    mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });

  it("a Sonnet-rule question runs on the engine model and bills engine", async () => {
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", role: "user", content: "Can you do a root cause on the churn KR?", conversationId: "conv-1" },
    ]);
    const { token } = mint();
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect((runToolLoop as any).mock.calls[0][0].model).toBe(AI_MODELS.sonnet);
    expect(consumeTokens).toHaveBeenCalledWith(expect.objectContaining({ model: "engine" }));
    expect(addPulseMessage).toHaveBeenCalledWith(expect.objectContaining({ modelUsed: "engine" }));
  });

  it("an ordinary question stays on the interface model", async () => {
    const { token } = mint();
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect((runToolLoop as any).mock.calls[0][0].model).toBe(AI_MODELS.haiku);
    expect(consumeTokens).toHaveBeenCalledWith(expect.objectContaining({ model: "interface" }));
  });

  it("at 80% budget a Sonnet-rule question stays on interface", async () => {
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", role: "user", content: "deep dive on Q3", conversationId: "conv-1" },
    ]);
    const { checkTokenBudget } = await import("../lib/billing/token-tracker");
    (checkTokenBudget as any).mockResolvedValueOnce({
      allowed: true, used: 40000, budget: 50000, usagePercent: 80, tier: "pro", isTrialing: false, meterMode: "enforce",
    });
    const { token } = mint();
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    expect((runToolLoop as any).mock.calls[0][0].model).toBe(AI_MODELS.haiku);
  });

  it("when the engine client cannot be built, the turn falls back to interface", async () => {
    (getPulseMessages as any).mockResolvedValue([
      { id: "msg-1", role: "user", content: "deep dive on Q3", conversationId: "conv-1" },
    ]);
    (getModelClient as any).mockImplementationOnce(async (role: string) => {
      throw new Error(`no ${role} model configured`);
    });
    const { token } = mint();
    const res = await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    const events = parseSseFrames(res.text).map((f) => f.event);
    expect(events).toContain("assistant_done");
    expect((runToolLoop as any).mock.calls[0][0].model).toBe(AI_MODELS.haiku);
    expect(consumeTokens).toHaveBeenCalledWith(expect.objectContaining({ model: "interface" }));
  });
});

describe("F4 PR B: Strategy Room rules on the stream route", () => {
  const roomAccess = () =>
    (assertConversationAccess as any).mockResolvedValue({
      ok: true,
      conversation: { id: "conv-1", userId: "u-creator", workspaceId: "ws-1", strategyRoomId: "room-1" },
    });
  const mint = (lastMessageId = "msg-1") =>
    mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId,
      purpose: "pace-chat-stream",
    });
  const run = async (lastMessageId?: string) => {
    const { token } = mint(lastMessageId);
    const res = await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    return { res, frames: parseSseFrames(res.text) };
  };

  it("room + [PACE_SKIP]: no assistant row, tokens still charged, assistant_done skipped then stream_complete", async () => {
    roomAccess();
    setHappyLoop({ finalText: "[PACE_SKIP]" });
    const { frames } = await run();
    expect(addPulseMessage).not.toHaveBeenCalled();
    expect(consumeTokens).toHaveBeenCalledTimes(1);
    const done = frames.find((f) => f.event === "assistant_done");
    expect(JSON.parse(done!.data)).toMatchObject({ skipped: true, messageId: null, finalText: "" });
    expect(frames.map((f) => f.event).slice(-1)).toEqual(["stream_complete"]);
    expect(dispatchSynthesisVerifier).not.toHaveBeenCalled();
  });

  it("private chat + [PACE_SKIP] is saved like any answer", async () => {
    setHappyLoop({ finalText: "[PACE_SKIP]" });
    await run();
    expect(addPulseMessage).toHaveBeenCalledWith(expect.objectContaining({ role: "assistant", content: "[PACE_SKIP]" }));
  });

  it("room: a newer assistant row does not block the turn", async () => {
    roomAccess();
    (getPulseMessages as any).mockResolvedValue([
      { id: "a1", role: "assistant", content: "answer to someone else", conversationId: "conv-1" },
      { id: "q2", role: "user", content: "my question", conversationId: "conv-1" },
    ]);
    const { res, frames } = await run("q2");
    expect(res.status).toBe(200);
    expect(frames.map((f) => f.event)).toContain("assistant_done");
  });

  it("room: a newer user row sends a superseded error over SSE, then stream_complete", async () => {
    roomAccess();
    (getPulseMessages as any).mockResolvedValue([
      { id: "q2", role: "user", content: "newer", conversationId: "conv-1" },
      { id: "q1", role: "user", content: "older", conversationId: "conv-1" },
    ]);
    const { res, frames } = await run("q1");
    expect(res.status).toBe(200);
    expect(frames.map((f) => f.event)).toEqual(["error", "stream_complete"]);
    expect(JSON.parse(frames[0].data).stage).toBe("superseded");
    expect(runToolLoop).not.toHaveBeenCalled();
  });

  it("private chat divergence is still an HTTP 409 (unchanged)", async () => {
    (getPulseMessages as any).mockResolvedValue([
      { id: "a1", role: "assistant", content: "x", conversationId: "conv-1" },
      { id: "msg-1", role: "user", content: "q", conversationId: "conv-1" },
    ]);
    const { token } = mint();
    const res = await request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`);
    expect(res.status).toBe(409);
  });

  it("room: the model gets the question plus 8 earlier rows and nothing saved after it", async () => {
    roomAccess();
    // newest first: one newer assistant row, then q20 (the question), then 19 older rows
    const older = Array.from({ length: 19 }, (_, i) => ({
      id: `m${19 - i}`, role: "user", content: `older ${19 - i}`, conversationId: "conv-1",
    }));
    (getPulseMessages as any).mockResolvedValue([
      { id: "a-late", role: "assistant", content: "late answer", conversationId: "conv-1" },
      { id: "q20", role: "user", content: "the question", conversationId: "conv-1" },
      ...older,
    ]);
    await run("q20");
    const sent = (runToolLoop as any).mock.calls[0][0].initialMessages;
    expect(sent).toHaveLength(9);
    expect(sent[sent.length - 1]).toEqual({ role: "user", content: "the question" });
    expect(sent.map((m: any) => m.content)).not.toContain("late answer");
  });

  // newest first: the question, then answer and question in turn, back to the first question
  const privateRows = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: i === 0 ? "msg-1" : `m${i}`, role: i % 2 ? "assistant" : "user", content: `c${i}`, conversationId: "conv-1",
    }));

  it("private chat sends a short conversation whole", async () => {
    (getPulseMessages as any).mockResolvedValue(privateRows(13));
    await run();
    const sent = (runToolLoop as any).mock.calls[0][0].initialMessages;
    expect(sent).toHaveLength(13);
    expect(sent[0]).toEqual({ role: "user", content: "c12" });
    expect(sent[12]).toEqual({ role: "user", content: "c0" });
  });

  // fails_when=a long private conversation costs more each turn until it no longer fits the model
  it("private chat sends only the newest rows of a long conversation, and reads no more than it needs", async () => {
    (getPulseMessages as any).mockResolvedValue(privateRows(TURN_READ_ROWS));
    await run();
    expect(getPulseMessages).toHaveBeenCalledWith("conv-1", { limit: TURN_READ_ROWS });
    const sent = (runToolLoop as any).mock.calls[0][0].initialMessages;
    // 40 rows kept; the oldest of them is an answer, so the history opens one row later.
    expect(sent).toHaveLength(PRIVATE_HISTORY_ROWS - 1);
    expect(sent[0]).toEqual({ role: "user", content: "c38" });
    expect(sent[sent.length - 1]).toEqual({ role: "user", content: "c0" });
  });

  it("room: a failed save sends error stage persist and no assistant_done", async () => {
    roomAccess();
    (addPulseMessage as any).mockRejectedValueOnce(new Error("db down"));
    const { frames } = await run();
    const events = frames.map((f) => f.event);
    expect(events).not.toContain("assistant_done");
    const err = frames.find((f) => f.event === "error");
    expect(JSON.parse(err!.data).stage).toBe("persist");
    expect(consumeTokens).toHaveBeenCalledTimes(1);
  });

  it("private chat: a failed save still sends assistant_done (unchanged)", async () => {
    (addPulseMessage as any).mockRejectedValueOnce(new Error("db down"));
    const { frames } = await run();
    expect(frames.map((f) => f.event)).toContain("assistant_done");
  });

  it("room turn with empty final text completes without a row", async () => {
    roomAccess();
    setHappyLoop({ finalText: "" });
    const { frames } = await run();
    expect(addPulseMessage).not.toHaveBeenCalled();
    expect(frames.map((f) => f.event).slice(-1)).toEqual(["stream_complete"]);
  });

  it("room turn survives a client disconnect and saves its answer", async () => {
    roomAccess();
    const http = await import("node:http");
    let sawAbort = false;
    (runToolLoop as any).mockImplementation(async (params: any) => {
      const signal: AbortSignal = params.abortSignal ?? params.ctx.abortSignal;
      await new Promise((r) => setTimeout(r, 300)); // the client disconnects during this wait
      sawAbort = signal.aborted;
      return {
        finalText: "Room answer.", toolCallsExecuted: [], inputTokens: 1, outputTokens: 1,
        iterations: 1, stopReason: "end_turn", hitIterationCap: false, timedOut: false, totalDurationMs: 300,
      };
    });
    const { token } = mint();
    const server = http.createServer(makeApp());
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const controller = new AbortController();
      const p = fetch(`http://127.0.0.1:${port}/api/pulse/chat/stream?token=${token}`, { signal: controller.signal }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 40));
      controller.abort();
      await p;
      await new Promise((r) => setTimeout(r, 500)); // let the loop finish server-side
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(sawAbort).toBe(false);
    expect(addPulseMessage).toHaveBeenCalledWith(expect.objectContaining({ role: "assistant", content: "Room answer." }));
  });
});

// protects=Pace offers, runs and describes only what the workspace's tier includes;
// fails_when=a locked tool reaches the model's tool list, the dispatch registry, a skill or the prompt;
// no_claim=which tier has which feature (tier-config.test.ts), or what any tool does.
describe("Pace's tools follow the workspace's tier", () => {
  async function turnFor(subscriptionTier: string) {
    (getWorkspace as any).mockResolvedValue({ id: "ws-1", name: "Test WS", paceEnabled: true, subscriptionTier });
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      lastMessageId: "msg-1",
      purpose: "pace-chat-stream",
    });
    await ssePromise(request(makeApp()).get(`/api/pulse/chat/stream?token=${token}`));
    const args = (runToolLoop as any).mock.calls[0][0];
    return {
      offered: args.tools.map((t: any) => t.name) as string[],
      runnable: args.toolRegistry.map((t: any) => t.name) as string[],
      skills: args.ctx.skillRegistry as Array<{ name: string; toolNames: string[] }> | undefined,
      system: args.system as string,
    };
  }
  // Paid tools exist only in the Cloud edition; the public copy has none to lock.
  const cloudOnly = (...names: string[]) => (isCloud ? names : []);
  const DRIFT_AND_DECISIONS = ["get_drift_findings", "capture_decision"];
  const TEAM_TOOLS = cloudOnly("search_decisions", "note_memory", "recall_memory", "auto_checkin", "slack_send_message", "search_slack_channels");
  const BUSINESS_TOOLS = cloudOnly("get_document_insights");

  afterEach(() => vi.unstubAllEnvs());

  it("Cloud Free is offered no drift, decision, memory, action, Slack or document tool, and cannot run one", async () => {
    const turn = await turnFor("free");
    for (const name of [...DRIFT_AND_DECISIONS, ...TEAM_TOOLS, ...BUSINESS_TOOLS]) {
      expect(turn.offered, name).not.toContain(name);
      expect(turn.runnable, name).not.toContain(name);
    }
    // The free tools are still there.
    expect(turn.runnable).toEqual(expect.arrayContaining(["create_okr", "get_plan_details", "search_github_prs"]));
    expect(turn.system).not.toContain("capture_decision");
    expect(turn.system).not.toContain("search_decisions");
    expect(turn.system).not.toContain("drift findings");
  });

  it("Team gets drift, decisions, memory, actions and Slack, and no documents", async () => {
    const turn = await turnFor("pro");
    expect(turn.offered).toEqual(expect.arrayContaining([...DRIFT_AND_DECISIONS, ...TEAM_TOOLS]));
    expect(turn.runnable).toEqual(expect.arrayContaining([...DRIFT_AND_DECISIONS, ...TEAM_TOOLS]));
    for (const name of BUSINESS_TOOLS) expect(turn.runnable, name).not.toContain(name);
    expect(turn.system).toContain("capture_decision");
    if (isCloud) expect(turn.system).toContain("search_decisions");
    expect(turn.system).toContain("drift findings");
  });

  it("Business gets every tool", async () => {
    const turn = await turnFor("pro_plus");
    expect(turn.runnable).toEqual(expect.arrayContaining([...DRIFT_AND_DECISIONS, ...TEAM_TOOLS, ...BUSINESS_TOOLS]));
  });

  it.runIf(isCloud)("the tracked-metric and watch-signal tools come with the signals fabric", async () => {
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "true");
    vi.stubEnv("PACE_SIGNAL_LINKING_ENABLED", "true");
    const { signalChatTools } = await import("../edition-apps");
    const names = signalChatTools().map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["track_metric", "watch_signal"]));

    const team = await turnFor("pro");
    for (const name of names) {
      expect(team.offered, name).not.toContain(name);
      expect(team.runnable, name).not.toContain(name);
    }
    (runToolLoop as any).mockClear();
    const business = await turnFor("pro_plus");
    expect(business.offered).toEqual(expect.arrayContaining(names));
    expect(business.runnable).toEqual(expect.arrayContaining(names));
  });

  it("a skill lists only tools the tier can run, and a skill left with none is not offered", async () => {
    vi.stubEnv("PACE_LOAD_SKILL_ENABLED", "true");
    const turn = await turnFor("free");
    expect(turn.skills?.length).toBeGreaterThan(0);
    for (const skill of turn.skills!) {
      expect(skill.toolNames.length, skill.name).toBeGreaterThan(0);
      for (const name of skill.toolNames) expect(turn.runnable, `${skill.name}: ${name}`).toContain(name);
    }
    const core = turn.skills!.find((s) => s.name === "core")!;
    expect(core.toolNames).toContain("get_plan_details");
    expect(core.toolNames).not.toContain("get_drift_findings");
    expect(turn.skills!.map((s) => s.name)).not.toContain("documents");
  });
});
