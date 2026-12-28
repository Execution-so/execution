/**
 * Authz tests for POST /api/pulse/onboarding, the interview route that sits
 * behind `requireAuth` alone.
 *
 * The Phase 1 pivot review closed the hole here: the body `workspaceId` used to
 * select only a token budget, and since T9 it selects which provider, endpoint
 * and API key the request runs on. This file pins the 403 semantics, and the
 * honest answers when the model is down or not configured.
 *
 * The first plan draft has one route, GET /generate-okrs/stream; its access
 * checks and its grounding block are pinned in pulse.stream.test.ts and
 * pulse.stream-token.test.ts.
 *
 * Driving pattern: mock the runner, storage, middleware and the Anthropic init
 * guard, then drive the registered Express handler with mock req/res.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// T6: getModelClient() now does a discrete pooled read for the per-workspace
// BYOK key. This suite does not exercise BYOK, so return the neutral config
// (no policy, no workspace key) and let the factory use the env key.
vi.mock("../lib/ai/policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async () => ({ policy: null, byokProviderKey: null })),
  writeWorkspaceModelKey: vi.fn(async () => {}),
}));
vi.mock("../middleware/rate-limit", () => ({
  streamTokenLimiter: (_req: any, _res: any, next: any) => next(),
  onboardingLimiter: (_req: any, _res: any, next: any) => next(),
  preWorkspaceOnboardingLimiter: (_req: any, _res: any, next: any) => next(),
}));

import type { Request, Response } from "express";

// vi.hoisted runs BEFORE the (hoisted) `import pulseRouter from "./pulse"`, so the
// env key is set before any module reads it. A plain top-level assignment would
// run too late (after import hoisting). The Anthropic SDK is mocked below, so the
// constructed client is never actually used.
vi.hoisted(() => {
  process.env.MY_ANTHROPIC_KEY = "test-key-not-used-because-runner-is-mocked";
});

// Every model call fails unless a test says otherwise (an outage by default).
const anthropicCreate = vi.hoisted(() =>
  vi.fn(async (): Promise<unknown> => {
    throw new Error("no model in tests");
  }),
);
vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    messages = { create: anthropicCreate };
    constructor(_opts: unknown) {}
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.body?.workspaceId ?? "ws-1";
    req.workspaceRole = "owner";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../middleware/require-pace-enabled", () => ({
  requireWorkspacePaceEnabled: (_req: any, _res: any, next: any) => next(),
}));

const storageMocks = vi.hoisted(() => ({
  getOrCreatePulseConversation: vi.fn(),
  getPulseMessages: vi.fn(),
  addPulseMessage: vi.fn(),
  getWorkspaceDashboardData: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceMembers: vi.fn(),
  getWorkspaceMember: vi.fn(),
  getPulseConversation: vi.fn(),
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
  getWorkspaceIntegrations: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  getRecentWorkspaceSignals: vi.fn(),
  getIntegrationCatalogRow: vi.fn(),
  getUserConversations: vi.fn(),
  createNewConversation: vi.fn(),
  deleteConversation: vi.fn(),
  updateConversationTitle: vi.fn(),
  updateConversationTimestamp: vi.fn(),
  getPlan: vi.fn(),
  getObjective: vi.fn(),
  getInitiative: vi.fn(),
}));

vi.mock("../storage", () => storageMocks);

vi.mock("../db", () => {
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const update = vi.fn().mockReturnValue({ set: updateSet });
  return { db: { update }, pool: {}, checkDatabaseConnection: async () => true };
});

vi.mock("../lib/billing/token-tracker", () => ({
  checkTokenBudget: vi.fn().mockResolvedValue({ allowed: true, remaining: 1_000_000, total: 1_000_000 }),
  consumeTokens: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn().mockResolvedValue("team-1"),
  canAssignToTeam: vi.fn().mockResolvedValue(true),
  TeamAccessError: class TeamAccessError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
  getUserTeamsDetail: vi.fn().mockResolvedValue([]),
}));

const runnerMocks = vi.hoisted(() => ({
  runStrategyGenerationV2: vi.fn(),
  getStrategyGenerationFallbackData: vi.fn(),
}));
vi.mock("../lib/pace/strategy-generation-runner", () => runnerMocks);

// These are imported by pulse.ts but not used by /onboarding. Mock them
// permissively so the route module loads cleanly.
vi.mock("../lib/pace/tool-loop", () => ({ runToolLoop: vi.fn() }));
vi.mock("../lib/pace/tools", () => ({ paceTools: [], paceToolSchemas: {} }));
vi.mock("../lib/pace/onboarding-state", () => ({
  ONBOARDING_TOOL: { name: "x" },
  ONBOARDING_TOOL_NAME: "x",
  emptyOnboardingState: () => ({}),
  formatStateForPrompt: () => "",
  getPriorOnboardingState: vi.fn().mockReturnValue({}),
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

import pulseRouter from "./pulse";

function findPostHandler(path: string) {
  const stack = (pulseRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === path && layer.route.methods?.post) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(`POST ${path} handler not found in router stack`);
}

async function runHandlerStack(
  handlers: Array<(req: any, res: any, next: any) => any>,
  req: Partial<Request>,
  res: Partial<Response>,
) {
  for (const handler of handlers) {
    let nextCalled = false;
    let nextErr: any = null;
    await new Promise<void>((resolve) => {
      const next = (err?: any) => {
        nextCalled = true;
        nextErr = err;
        resolve();
      };
      const result = handler(req as any, res as any, next);
      if (result && typeof (result as any).then === "function") {
        (result as Promise<unknown>).then(
          () => { if (!nextCalled) resolve(); },
          (e: any) => { nextErr = e; resolve(); },
        );
      } else if (!nextCalled) {
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return; // handler ended the response
  }
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn().mockReturnThis();
  return { json, status } as any;
}

function statusCodeOf(res: any): number | undefined {
  return res.status.mock.calls.length ? res.status.mock.calls[0][0] : undefined;
}

/** Minimal happy-path storage wiring. */
function defaultStorageWiring() {
  storageMocks.getPulseConversation.mockResolvedValue({ id: "conv-1", userId: "user-1", workspaceId: "11111111-1111-4111-8111-111111111111" });
  storageMocks.getWorkspaceMember.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1", role: "owner" });
  storageMocks.getPulseMessages.mockResolvedValue([
    { role: "assistant", content: "Hi! What does your company do?" },
    { role: "user", content: "B2B SaaS for product orgs." },
  ]);
  storageMocks.getDefaultTeam.mockResolvedValue({ id: "team-default", name: "Company" });
  storageMocks.getWorkspacePlans.mockResolvedValue([]);
  storageMocks.deletePlan.mockResolvedValue(undefined);
  storageMocks.deleteOnboardingDraftPlan.mockResolvedValue(undefined);
  storageMocks.createPlan.mockImplementation(async (input: any) => ({ id: "plan-new", ...input }));
  storageMocks.createObjective.mockImplementation(async (input: any) => ({
    id: `obj-${input.title.replace(/\s+/g, "-")}`, ...input,
  }));
  let krCounter = 0;
  storageMocks.createKeyResult.mockImplementation(async (input: any) => ({ id: `kr-${++krCounter}`, ...input }));
  let initCounter = 0;
  storageMocks.createInitiative.mockImplementation(async (input: any) => ({ id: `init-${++initCounter}`, ...input }));
  storageMocks.linkInitiativeToKR.mockResolvedValue(undefined);
  // Grounding helpers default to "no active sources" → empty block.
  storageMocks.getWorkspaceIntegrations.mockResolvedValue([]);
  storageMocks.getGithubInstallationByWorkspace.mockResolvedValue(undefined);
  storageMocks.getRecentWorkspaceSignals.mockResolvedValue([]);
  storageMocks.getIntegrationCatalogRow.mockResolvedValue(null);
  // V2 runner returns a minimal valid strategy so persist proceeds.
  runnerMocks.runStrategyGenerationV2.mockResolvedValue({
    data: {
      objectives: [
        { title: "Grow", description: "", keyResults: [{ title: "kr1", baseline: "0", target: "10", unit: "count" }] },
      ],
      initiatives: [{ title: "Init", description: "", linkedObjective: "Grow", startDate: "2026-06-01", endDate: "2026-06-30" }],
      focusArea: "",
      insight: "",
    },
    isFallback: false,
  });
  runnerMocks.getStrategyGenerationFallbackData.mockReturnValue({ objectives: [], initiatives: [], focusArea: "", insight: "" });
}

describe("POST /api/pulse/onboarding — workspace + conversation authz (Phase 1 pivot review)", () => {
  const findOnboardingHandler = () => findPostHandler("/onboarding");

  beforeEach(() => {
    vi.clearAllMocks();
    defaultStorageWiring();
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", name: "Acme" });
    storageMocks.getOrCreatePulseConversation.mockResolvedValue({ id: "conv-1" });
    storageMocks.addPulseMessage.mockResolvedValue(undefined);
  });

  it("403s a body workspaceId the caller is not a member of, before any workspace read", async () => {
    storageMocks.getWorkspaceMember.mockResolvedValue(null);
    const res = makeRes();
    await runHandlerStack(
      findOnboardingHandler(),
      { body: { message: "hi", workspaceId: "11111111-1111-4111-8111-111111111111" }, headers: {}, params: {} } as any,
      res,
    );
    expect(statusCodeOf(res)).toBe(403);
    // The body workspaceId now picks the provider/endpoint/key (T9), so it must
    // not reach getWorkspace or the model factory at all.
    expect(storageMocks.getWorkspace).not.toHaveBeenCalled();
    expect(storageMocks.getOrCreatePulseConversation).not.toHaveBeenCalled();
  });

  it("404s a conversationId owned by another user, exactly as a missing one, without reading its transcript", async () => {
    storageMocks.getPulseConversation.mockResolvedValue({
      id: "conv-1",
      userId: "someone-else",
      workspaceId: "ws-1",
    });
    const res = makeRes();
    await runHandlerStack(
      findOnboardingHandler(),
      {
        body: { message: "hi", conversationId: "22222222-2222-4222-8222-222222222222" },
        headers: {},
        params: {},
      } as any,
      res,
    );
    expect(statusCodeOf(res)).toBe(404);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "Conversation not found" });
    expect(storageMocks.getPulseMessages).not.toHaveBeenCalled();
  });

  it("404s a conversationId that does not exist", async () => {
    storageMocks.getPulseConversation.mockResolvedValue(null);
    const res = makeRes();
    await runHandlerStack(
      findOnboardingHandler(),
      {
        body: { message: "hi", conversationId: "22222222-2222-4222-8222-222222222222" },
        headers: {},
        params: {},
      } as any,
      res,
    );
    expect(statusCodeOf(res)).toBe(404);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "Conversation not found" });
  });

  it("allows the pre-workspace first turn (no workspaceId, no conversationId)", async () => {
    const res = makeRes();
    await runHandlerStack(findOnboardingHandler(), { body: { message: "hi" }, headers: {}, params: {} } as any, res);
    expect(statusCodeOf(res)).not.toBe(403);
    expect(res.json).toHaveBeenCalled();
    expect(storageMocks.getWorkspaceMember).not.toHaveBeenCalled();
  });

  it("allows a member with an owned conversation", async () => {
    storageMocks.getPulseConversation.mockResolvedValue({ id: "conv-1", userId: "user-1", workspaceId: "11111111-1111-4111-8111-111111111111" });
    storageMocks.getWorkspaceMember.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1", role: "owner" });
    storageMocks.getPulseMessages.mockResolvedValue([]);
    const res = makeRes();
    await runHandlerStack(
      findOnboardingHandler(),
      {
        body: {
          message: "hi",
          workspaceId: "11111111-1111-4111-8111-111111111111",
          conversationId: "22222222-2222-4222-8222-222222222222",
        },
        headers: {},
        params: {},
      } as any,
      res,
    );
    expect(statusCodeOf(res)).not.toBe(403);
    expect(res.json).toHaveBeenCalled();
  });
});

describe("POST /api/pulse/onboarding - an AI outage answers honestly in production, the mock stays for dev", () => {
  const findOnboardingHandler = () => findPostHandler("/onboarding");
  const memberTurn = () => ({
    body: {
      message: "We sell B2B SaaS",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      conversationId: "22222222-2222-4222-8222-222222222222",
    },
    headers: {},
    params: {},
  });

  beforeEach(() => {
    vi.clearAllMocks();
    defaultStorageWiring();
    storageMocks.getWorkspace.mockResolvedValue({ id: "ws-1", name: "Acme" });
    storageMocks.getPulseMessages.mockResolvedValue([]);
    storageMocks.addPulseMessage.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The mocked model call throws: the same catch a credit-exhausted key lands in
  // (2026-09-06 outage).
  it("503s with ai_unavailable in production instead of the canned mock reply", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, res);
    expect(statusCodeOf(res)).toBe(503);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "ai_unavailable" });
    const assistantSaves = storageMocks.addPulseMessage.mock.calls.filter((c) => c[0].role === "assistant");
    expect(assistantSaves).toHaveLength(0);
  });

  // A refused key (401) is not an outage that passes: "send that again in a minute" would be untrue.
  it("503s with ai_key_rejected when the provider refuses the key", async () => {
    vi.stubEnv("NODE_ENV", "production");
    anthropicCreate.mockRejectedValueOnce(Object.assign(new Error("invalid x-api-key"), { status: 401 }));
    const res = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, res);
    expect(statusCodeOf(res)).toBe(503);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "ai_key_rejected" });
  });

  // Its own code: with no key, "send that again in a minute" would be untrue forever.
  it("503s with ai_not_configured in production when no AI key is configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MY_ANTHROPIC_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const res = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, res);
    expect(statusCodeOf(res)).toBe(503);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "ai_not_configured" });
  });

  // fails_when=a server with no key, or a failed model call, answers with the canned replies unasked
  it("answers honestly outside production too: no canned reply without PACE_MOCK_REPLIES", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PACE_MOCK_REPLIES", "");
    const failed = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, failed);
    expect(statusCodeOf(failed)).toBe(503);
    expect(failed.json).toHaveBeenCalledWith({ success: false, error: "ai_unavailable" });

    vi.stubEnv("MY_ANTHROPIC_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const noKey = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, noKey);
    expect(statusCodeOf(noKey)).toBe(503);
    expect(noKey.json).toHaveBeenCalledWith({ success: false, error: "ai_not_configured" });

    const assistantSaves = storageMocks.addPulseMessage.mock.calls.filter((c) => c[0].role === "assistant");
    expect(assistantSaves).toHaveLength(0);
  });

  it("keeps the mock reply for a laptop that asks for it (PACE_MOCK_REPLIES=true, never in production)", async () => {
    vi.stubEnv("PACE_MOCK_REPLIES", "true");
    vi.stubEnv("NODE_ENV", "development");
    const dev = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, dev);
    expect(statusCodeOf(dev)).toBeUndefined();
    expect(dev.json).toHaveBeenCalledWith({ success: true, data: expect.objectContaining({ response: expect.any(String) }) });

    vi.stubEnv("NODE_ENV", "production");
    const prod = makeRes();
    await runHandlerStack(findOnboardingHandler(), memberTurn() as any, prod);
    expect(statusCodeOf(prod)).toBe(503);
  });
});
