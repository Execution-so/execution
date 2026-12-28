/**
 * Route tests for GET /api/pulse/conversations/:id/messages — Bucket 2 ch.2
 *
 * Pins the batched FK join contract: citations[] and verdict|null must be
 * hydrated per message via two IN queries (one per table), not N per message.
 *
 * Architecture: the handler calls db.select() directly for:
 *   1. pulseConversations (ownership check)
 *   2. agentActions (existing, attached to messages)
 *   3. pulseMessageCitations (ch.2 new)
 *   4. pulseVerifierVerdicts (ch.2 new)
 *
 * We mock ../db with a table-routing select() that inspects the .from()
 * argument name to return per-table fixture data, and ../storage for
 * getPulseMessages. All other pulse.ts imports are stubbed permissively.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// --- env guards -------------------------------------------------------
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

// --- SDK stub ---------------------------------------------------------
vi.mock("@anthropic-ai/sdk", () => ({
  default: class { constructor(_o: unknown) {} },
}));

// --- DB mock ----------------------------------------------------------
// The handler calls db.select() four times (conv check, agentActions,
// citations, verdicts). We route each call by inspecting the table object
// passed to .from() — each Drizzle table object has a [$name] or [Symbol]
// key. We use the table's internal name string accessed via Object.values.
//
// Simpler approach: track call index. Each test resets dbSelectResults to
// an array of 4 arrays (per-call return values).
const {
  dbSelectSpy,
  setDbResults,
} = vi.hoisted(() => {
  // Shared mutable state — updated by setDbResults() before each test
  let _results: any[][] = [[], [], [], [], []];
  let _callIndex = 0;

  const dbSelectSpy = vi.fn();

  function setDbResults(results: any[][]) {
    _results = results;
    _callIndex = 0;
  }

  // Build a fully-chainable thenable builder. Every terminal method
  // (limit, orderBy) returns a Promise. The chain itself is also thenable
  // so `await db.select().from().where()` works without a terminal call.
  function makeChain(value: any[]) {
    const p = Promise.resolve(value);
    const chain: any = {
      from: vi.fn().mockImplementation(() => chain),
      where: vi.fn().mockImplementation(() => chain),
      orderBy: vi.fn().mockImplementation(() => p),
      limit: vi.fn().mockImplementation(() => p),
      then: (resolve: any, reject: any) => p.then(resolve, reject),
      catch: (reject: any) => p.catch(reject),
      finally: (fn: any) => p.finally(fn),
    };
    return chain;
  }

  // Each call to select() captures the next result slot
  dbSelectSpy.mockImplementation(() => {
    const idx = _callIndex++;
    const resolvedValue = _results[idx] ?? [];
    return makeChain(resolvedValue);
  });

  return { dbSelectSpy, setDbResults };
});

vi.mock("../db", () => ({
  db: {
    select: dbSelectSpy,
    insert: vi.fn(() => ({ values: vi.fn(() => Promise.resolve()) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(() => Promise.resolve()) })) })),
  },
}));
// The three extras queries live in server/lib/pace/message-extras.ts, which
// imports "../../db". The vitest alias only catches "../db", so without this
// second mock that file would read the real database and the spy would see
// one call, not four.
vi.mock("../../server/db", () => ({ db: { select: dbSelectSpy }, pool: {} }));

// --- Storage mock -----------------------------------------------------
const storageMocks = vi.hoisted(() => ({
  getOrCreatePulseConversation: vi.fn(),
  getPulseMessages: vi.fn(),
  addPulseMessage: vi.fn(),
  getWorkspaceDashboardData: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceMembers: vi.fn(),
  getWorkspaceMember: vi.fn(),
  getWorkspacePlans: vi.fn(),
  getPlanObjectives: vi.fn(),
  getObjectiveKeyResults: vi.fn(),
  getWorkspaceInitiatives: vi.fn(),
  createPlan: vi.fn(),
  deletePlan: vi.fn(),
  deleteOnboardingDraftPlan: vi.fn(),
  createObjective: vi.fn(),
  createKeyResult: vi.fn(),
  createInitiative: vi.fn(),
  linkInitiativeToKR: vi.fn(),
  getKeyResult: vi.fn(),
  updateKeyResult: vi.fn(),
  createKRCheckin: vi.fn(),
  calculateKRProgress: vi.fn(),
  createAuditLog: vi.fn(),
  getDefaultTeam: vi.fn(),
  createKrRelationship: vi.fn(),
  getWorkspaceTeams: vi.fn(),
  createAgentAction: vi.fn(),
  getAgentAction: vi.fn(),
  getWorkspaceIntegrations: vi.fn(),
  getUserConversations: vi.fn(),
  createNewConversation: vi.fn(),
  deleteConversation: vi.fn(),
  updateConversationTitle: vi.fn(),
  updateConversationTimestamp: vi.fn(),
  getPlan: vi.fn(),
  getObjective: vi.fn(),
  getInitiative: vi.fn(),
  getPulseConversation: vi.fn(),
  trackAIUsage: vi.fn(),
}));

vi.mock("../storage", () => storageMocks);

// --- Middleware stubs -------------------------------------------------
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u-1", email: "test@example.com", fullName: "Test User", jobTitle: null };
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
  paceLimiter: (_req: any, _res: any, next: any) => next(),
  aiRateLimiter: (_req: any, _res: any, next: any) => next(),
  globalRateLimiter: (_req: any, _res: any, next: any) => next(),
}));

// --- Permissive stubs for pulse.ts module-level imports --------------
vi.mock("../lib/pace/tool-loop", () => ({ runToolLoop: vi.fn() }));
vi.mock("../lib/pace/tools", () => ({ paceTools: [], paceToolSchemas: {} }));
vi.mock("../lib/pace/onboarding-state", () => ({
  ONBOARDING_TOOL: { name: "x" },
  ONBOARDING_TOOL_NAME: "x",
  emptyOnboardingState: () => ({}),
  formatStateForPrompt: () => "",
  getPriorOnboardingState: vi.fn().mockResolvedValue({}),
  parseOnboardingToolResponse: () => null,
}));
vi.mock("../lib/strategy-graph/graph-context-builder", () => ({
  buildStrategyGraphContext: vi.fn().mockResolvedValue(""),
}));
vi.mock("../lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/documents/document-context-builder", () => ({
  buildDocumentContext: vi.fn().mockResolvedValue(""),
}));
vi.mock("../lib/prompt-sanitizer", () => ({
  sanitizeForPrompt: (s: string) => s,
}));
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../lib/email-templates", () => ({ renderInvitationEmail: vi.fn() }));
vi.mock("../lib/auth", () => ({
  generateInvitationToken: () => "token",
  getInvitationExpiry: () => new Date(),
}));
vi.mock("../lib/pace/handlers/create-okr-handler", () => ({ performCreateOkr: vi.fn() }));
vi.mock("../lib/dashboard/list-response", () => ({
  limitQuerySchema: { safeParse: () => ({ success: true, data: { limit: 50 } }) },
  paginateAndCount: (rows: any[]) => ({ items: rows, count: rows.length }),
}));
vi.mock("../lib/billing/token-tracker", () => ({
  checkTokenBudget: vi.fn().mockResolvedValue({ allowed: true, remaining: 1_000_000, total: 1_000_000 }),
  consumeTokens: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn().mockResolvedValue("team-1"),
  canAssignToTeam: vi.fn().mockResolvedValue(true),
  TeamAccessError: class TeamAccessError extends Error {
    code: string;
    constructor(code: string, message?: string) {
      super(message ?? code);
      this.code = code;
    }
  },
  getUserTeamsDetail: vi.fn().mockResolvedValue([]),
  assertCanReadTeam: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/pace/strategy-generation-runner", () => ({
  runStrategyGenerationV2: vi.fn(),
  getStrategyGenerationFallbackData: vi.fn().mockReturnValue({ objectives: [] }),
}));
vi.mock("../lib/pace/strategy-generation-streaming-runner", () => ({
  runStrategyGenerationStreaming: vi.fn(),
}));
vi.mock("../lib/pace/surface-proposed-action", () => ({
  surfaceProposedAction: vi.fn(),
}));
vi.mock("../lib/onboarding/persist-strategy", () => ({
  persistOnboardingStrategy: vi.fn(),
}));
vi.mock("../lib/auth/stream-token", () => ({
  mintStreamToken: vi.fn().mockReturnValue("fake-token"),
  verifyStreamToken: vi.fn().mockResolvedValue({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1", messageId: "msg-1" }),
}));
vi.mock("../lib/sse/sse-writer", () => ({
  openSseStream: vi.fn(),
}));
vi.mock("../lib/pulse-conversation-access", () => ({
  assertConversationAccess: vi.fn().mockResolvedValue(undefined),
}));

// --- Import router after all mocks -----------------------------------
import pulseRouter from "./pulse";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/pulse", pulseRouter);
  return app;
}

const CONV_ID = "conv-aaaa";
const WS_ID = "ws-1111";

// Minimal conversation fixture (ownership check passes)
const CONV = {
  id: CONV_ID,
  userId: "u-1",
  workspaceId: WS_ID,
  title: "Test conversation",
  createdAt: new Date("2026-01-01T10:00:00Z"),
  updatedAt: new Date("2026-01-01T10:00:00Z"),
};

// Factory for a message fixture
function makeMsg(id: string, role: "user" | "assistant" = "assistant") {
  return {
    id,
    conversationId: CONV_ID,
    role,
    content: `message ${id}`,
    createdAt: new Date("2026-01-01T10:00:00Z"),
    updatedAt: new Date("2026-01-01T10:00:00Z"),
    tokenCount: null,
    metadata: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Reset select spy implementation each test
  let callIndex = 0;
  let results: any[][] = [[], [], [], []];
  (dbSelectSpy as any).__callIndex = 0;
  (dbSelectSpy as any).__results = results;
});

// Helper: sets up the 4 db.select() call return values for the messages handler:
//   call 0: pulseConversations (ownership)
//   call 1: agentActions (actions)
//   call 2: pulseMessageCitations (ch.2)
//   call 3: pulseVerifierVerdicts (ch.2)
function setupDbCalls(opts: {
  conv?: any;
  agentActions?: any[];
  citations?: any[];
  verdicts?: any[];
}) {
  setDbResults([
    opts.conv !== undefined ? [opts.conv] : [CONV],
    opts.agentActions ?? [],
    opts.citations ?? [],
    opts.verdicts ?? [],
  ]);
}

describe("GET /conversations/:id/messages — ch.2 citations + verdicts", () => {
  it("messages include citations array via FK", async () => {
    const msg = makeMsg("msg-1");
    storageMocks.getPulseMessages.mockResolvedValue([msg]);

    const citation1 = {
      id: "cit-1",
      messageId: "msg-1",
      ref: 1,
      source: "key_result" as const,
      rowId: "kr-abc",
      externalUrl: null,
      createdAt: new Date("2026-01-01T10:00:01Z"),
    };
    const citation2 = {
      id: "cit-2",
      messageId: "msg-1",
      ref: 2,
      source: "initiative" as const,
      rowId: "init-xyz",
      externalUrl: null,
      createdAt: new Date("2026-01-01T10:00:02Z"),
    };

    setupDbCalls({ citations: [citation1, citation2] });

    const res = await request(makeApp())
      .get(`/api/pulse/conversations/${CONV_ID}/messages`)
      .set("x-workspace-id", WS_ID);

    expect(res.status).toBe(200);
    expect(res.body.data.messages).toHaveLength(1);
    const citations = res.body.data.messages[0].citations;
    expect(citations).toHaveLength(2);
    expect(citations[0]).toMatchObject({ ref: 1, source: "key_result", rowId: "kr-abc" });
    expect(citations[1]).toMatchObject({ ref: 2, source: "initiative", rowId: "init-xyz" });
  });

  it("messages include verdict via FK", async () => {
    const msg = makeMsg("msg-2");
    storageMocks.getPulseMessages.mockResolvedValue([msg]);

    const verdict = {
      id: "verd-1",
      messageId: "msg-2",
      grounded: true,
      issues: [],
      confidence: "0.92",
      latencyMs: 1200,
      createdAt: new Date("2026-01-01T10:00:05Z"),
    };

    setupDbCalls({ verdicts: [verdict] });

    const res = await request(makeApp())
      .get(`/api/pulse/conversations/${CONV_ID}/messages`)
      .set("x-workspace-id", WS_ID);

    expect(res.status).toBe(200);
    expect(res.body.data.messages).toHaveLength(1);
    const v = res.body.data.messages[0].verdict;
    expect(v).not.toBeNull();
    expect(v).toMatchObject({ grounded: true, confidence: "0.92" });
  });

  it("message with neither: citations=[], verdict=null", async () => {
    const msg = makeMsg("msg-3", "user");
    storageMocks.getPulseMessages.mockResolvedValue([msg]);

    setupDbCalls({}); // empty citations + verdicts

    const res = await request(makeApp())
      .get(`/api/pulse/conversations/${CONV_ID}/messages`)
      .set("x-workspace-id", WS_ID);

    expect(res.status).toBe(200);
    expect(res.body.data.messages).toHaveLength(1);
    expect(res.body.data.messages[0].citations).toEqual([]);
    expect(res.body.data.messages[0].verdict).toBeNull();
  });

  it("batched query (NOT N+1): db.select called exactly 4 times for 5 messages", async () => {
    // 5 messages — if N+1 that would be 5×2+2=12 calls; correct is always 4
    const msgs = ["m1", "m2", "m3", "m4", "m5"].map((id) => makeMsg(id));
    storageMocks.getPulseMessages.mockResolvedValue(msgs);

    setupDbCalls({
      citations: [
        { id: "c1", messageId: "m1", ref: 1, source: "key_result", rowId: "kr-1", externalUrl: null, createdAt: new Date() },
        { id: "c2", messageId: "m3", ref: 1, source: "initiative", rowId: "init-1", externalUrl: null, createdAt: new Date() },
      ],
      verdicts: [
        { id: "v1", messageId: "m2", grounded: false, issues: [{ type: "unsupported", claim: "x", reason: "y" }], confidence: "0.45", latencyMs: 900, createdAt: new Date() },
      ],
    });

    const res = await request(makeApp())
      .get(`/api/pulse/conversations/${CONV_ID}/messages`)
      .set("x-workspace-id", WS_ID);

    expect(res.status).toBe(200);
    expect(res.body.data.messages).toHaveLength(5);

    // Batched: exactly 4 db.select() calls total regardless of message count:
    //   call 0 = pulseConversations (ownership)
    //   call 1 = agentActions
    //   call 2 = pulseMessageCitations (one IN query)
    //   call 3 = pulseVerifierVerdicts (one IN query)
    expect(dbSelectSpy).toHaveBeenCalledTimes(4);

    // Spot-check: m1 has citation, m2 has verdict, m3 has citation, rest empty
    const byId = Object.fromEntries(res.body.data.messages.map((m: any) => [m.id, m]));
    expect(byId["m1"].citations).toHaveLength(1);
    expect(byId["m1"].verdict).toBeNull();
    expect(byId["m2"].citations).toEqual([]);
    expect(byId["m2"].verdict).toMatchObject({ grounded: false });
    expect(byId["m3"].citations).toHaveLength(1);
    expect(byId["m4"].citations).toEqual([]);
    expect(byId["m4"].verdict).toBeNull();
  });
});

describe("GET /conversations/:id/messages — card-bridge messageId attach", () => {
  it("attaches a messageId-linked action even when proposedAt is far outside the ±30s window", async () => {
    const msg = makeMsg("msg-link", "assistant"); // createdAt 2026-01-01T10:00:00Z
    storageMocks.getPulseMessages.mockResolvedValue([msg]);
    setupDbCalls({ agentActions: [{
      id: "aa-1", messageId: "msg-link", actionType: "composio_execute",
      actionPayload: { catalogKey: "notion" }, status: "proposed",
      expiresAt: new Date("2026-01-03T10:00:00Z"),
      proposedAt: new Date("2026-01-01T09:00:00Z"), // 1h BEFORE — outside the window
      linkedKeyResultId: "kr-1",
    }] });
    const res = await request(makeApp()).get(`/api/pulse/conversations/${CONV_ID}/messages`).set("x-workspace-id", WS_ID);
    expect(res.status).toBe(200);
    expect(res.body.data.messages[0].proposedActions).toHaveLength(1);
    expect(res.body.data.messages[0].proposedActions[0]).toMatchObject({ id: "aa-1", actionType: "composio_execute", status: "proposed", linked: true });
  });

  it("a messageId-linked action does NOT attach to a different loaded message", async () => {
    const other = makeMsg("msg-B", "assistant");
    storageMocks.getPulseMessages.mockResolvedValue([other]);
    setupDbCalls({ agentActions: [{
      id: "aa-2", messageId: "msg-A", actionType: "composio_execute", actionPayload: {}, status: "proposed",
      expiresAt: new Date("2026-01-03T10:00:00Z"),
      proposedAt: new Date("2026-01-01T10:00:01Z"), // inside msg-B's window, but linked to msg-A
    }] });
    const res = await request(makeApp()).get(`/api/pulse/conversations/${CONV_ID}/messages`).set("x-workspace-id", WS_ID);
    expect(res.body.data.messages[0].proposedActions).toBeUndefined();
  });

  it("a legacy null-messageId action still attaches via the window (regression)", async () => {
    const msg = makeMsg("msg-leg", "assistant");
    storageMocks.getPulseMessages.mockResolvedValue([msg]);
    setupDbCalls({ agentActions: [{
      id: "aa-3", messageId: null, actionType: "create_okr", actionPayload: {}, status: "proposed",
      expiresAt: new Date("2026-01-03T10:00:00Z"),
      proposedAt: new Date("2026-01-01T10:00:05Z"), // +5s, inside window
    }] });
    const res = await request(makeApp()).get(`/api/pulse/conversations/${CONV_ID}/messages`).set("x-workspace-id", WS_ID);
    expect(res.body.data.messages[0].proposedActions).toHaveLength(1);
    expect(res.body.data.messages[0].proposedActions[0].id).toBe("aa-3");
    expect(res.body.data.messages[0].proposedActions[0].linked).toBe(false);
  });
});
