import { isCloud } from "../test-support/edition";
/**
 * F3 (final whole-branch review, 2026-09-23): `buildWorkspaceContext` is kept
 * and used by the stream route, but the test guarding its 2026-08-25 prod
 * repro was deleted with the legacy chat loop in 3c1111d8
 * (server/routes/pulse-nonstream-message-link.test.ts). Recovered here with
 * only the mocks buildWorkspaceContext's own code path needs to import
 * `./pulse` cleanly, see pulse.authz.test.ts for the scaffold this borrows,
 * which already proves this mock set loads the current pulse.ts.
 *
 * 2026-08-25 prod repro: the INTERNAL KR ID MAP is capped (5 plans x 3
 * objectives x 3 KRs) and nothing told the model it was partial, so Pace said
 * a real 4th KR "does not exist". buildWorkspaceContext now emits one
 * "(+N more ...)" line per truncated plan / objective; system-prompt.ts
 * renders them under the map (see system-prompt.test.ts for the render side).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
  process.env.STREAM_TOKEN_SECRET = "test-secret-at-least-32-chars-long-12345678";
});

vi.mock("../lib/ai/policy-store", () => ({
  readWorkspaceModelConfig: vi.fn(async () => ({ policy: null, byokProviderKey: null })),
  writeWorkspaceModelKey: vi.fn(async () => {}),
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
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
  getWorkspaceTeams: vi.fn(),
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
  getSignalKrLinks: (...a: any[]) => conflictMocks.getSignalKrLinks(...a),
}));

vi.mock("../storage", () => storageMocks);
vi.mock("../storage-scoped", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../storage-scoped")>()),
  getKeyResultInWorkspace: (...a: any[]) => conflictMocks.getKeyResultInWorkspace(...a),
}));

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

vi.mock("../lib/pace/strategy-generation-runner", () => ({
  runStrategyGenerationV2: vi.fn(),
  getStrategyGenerationFallbackData: vi.fn(),
}));

// These are imported by pulse.ts but not exercised by buildWorkspaceContext.
// Mocked permissively so the module loads cleanly.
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
  buildDocumentContext: vi.fn().mockResolvedValue({ companyInsights: "", teamInsights: "", recentUploads: "" }),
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

const memoryMocks = vi.hoisted(() => ({
  recallRecentMemories: vi.fn(async () => []),
  recallKnowledgeAcrossIntegrations: vi.fn(async () => []),
  countKnowledgeByIntegration: vi.fn(async () => ({})),
}));
vi.mock("../lib/pace/memory/storage", () => ({ recallRecentMemories: memoryMocks.recallRecentMemories }));
vi.mock("../lib/pace/knowledge/recall-knowledge", () => ({
  recallKnowledgeAcrossIntegrations: memoryMocks.recallKnowledgeAcrossIntegrations,
  countKnowledgeByIntegration: memoryMocks.countKnowledgeByIntegration,
}));

const conflictMocks = vi.hoisted(() => ({
  getSignalKrLinks: vi.fn(async () => [] as any[]),
  loadKrSourceConflicts: vi.fn(async () => new Map()),
  getKeyResultInWorkspace: vi.fn(),
}));
vi.mock("../lib/signals/source-conflict", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/signals/source-conflict")>()),
  loadKrSourceConflicts: conflictMocks.loadKrSourceConflicts,
}));

import { buildWorkspaceContext } from "./pulse";

const WS_ID = "00000000-0000-0000-0000-000000001111";

beforeEach(() => {
  vi.clearAllMocks();
  storageMocks.getWorkspace.mockResolvedValue({ id: WS_ID, name: "WS", subscriptionTier: "enterprise" });
  storageMocks.getWorkspaceDashboardData.mockResolvedValue({ atRiskKRs: [], blockedInitiatives: [] });
  storageMocks.getWorkspaceMembers.mockResolvedValue([]);
  storageMocks.getWorkspaceInitiatives.mockResolvedValue([]);
  storageMocks.getWorkspaceTeams.mockResolvedValue([]);
});

describe("buildWorkspaceContext - INTERNAL KR ID MAP omission markers", () => {
  const kr = (id: string, title: string) => ({
    id, title, status: "on_track", baseline: "0", target: "100", currentValue: "10", unit: "%",
  });
  const obj = (id: string, title: string) => ({ id, title, updatedAt: new Date().toISOString() });

  // 2026-11-17 prod repro: a workspace with one plan, 4 objectives and 13 KRs. The
  // nested caps (3 objectives x 5 KRs) cut the 4th objective, and Pace said
  // "LinkedIn audience and engagement growth" was not in the workspace. The
  // map now takes up to 75 KRs in order, whatever objective they sit under.
  it("lists every KR of a small workspace, whatever the objective count", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([
      { id: "p1", name: "2026", status: "completed", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" },
    ]);
    storageMocks.getPlanObjectives.mockResolvedValue([obj("o1", "Launch"), obj("o2", "Grow"), obj("o3", "Revenue"), obj("o4", "Marketing")]);
    const counts: Record<string, number> = { o1: 5, o2: 1, o3: 4, o4: 3 };
    storageMocks.getObjectiveKeyResults.mockImplementation(async (o: string) =>
      Array.from({ length: counts[o] }, (_, i) => kr(`${o}-k${i}`, `${o} KR ${i}`)),
    );

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.krMapOmissions).toEqual([]);
    expect(ctx.krReferenceList).toHaveLength(13);
    expect(ctx.krReferenceList.join("\n")).toContain("o4 KR 2");
  });

  it("stops at 75 KRs and marks each objective it cut, in map order", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([
      { id: "p1", name: "Q3", status: "completed", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" },
    ]);
    storageMocks.getPlanObjectives.mockResolvedValue([obj("o1", "Grow"), obj("o2", "Retain"), obj("o3", "Ship")]);
    const counts: Record<string, number> = { o1: 70, o2: 8, o3: 2 };
    storageMocks.getObjectiveKeyResults.mockImplementation(async (o: string) =>
      Array.from({ length: counts[o] }, (_, i) => kr(`${o}-k${i}`, `${o} KR ${i}`)),
    );

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.krReferenceList).toHaveLength(75);
    expect(ctx.krMapOmissions).toEqual([
      '(+3 more KRs in objective "Retain" not listed - call get_plan_details for plan "Q3")',
      '(+2 more KRs in objective "Ship" not listed - call get_plan_details for plan "Q3")',
    ]);
  });

  it("emits no markers when everything fits under the caps", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([
      { id: "p1", name: "Q3", status: "completed", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" },
    ]);
    storageMocks.getPlanObjectives.mockResolvedValue([obj("o1", "Grow")]);
    storageMocks.getObjectiveKeyResults.mockResolvedValue([kr("k1", "DAU"), kr("k2", "WAU")]);

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.krMapOmissions).toEqual([]);
    expect(ctx.krReferenceList).toHaveLength(2);
  });

  // 2026-11-28 self-host proof: an onboarding draft KR has no baseline (null),
  // the map printed "Current: 0" and Pace told the user the baseline was 0.
  it("says no baseline yet for a KR with no baseline, never Current: 0", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([
      { id: "p1", name: "Q3", status: "completed", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" },
    ]);
    storageMocks.getPlanObjectives.mockResolvedValue([obj("o1", "Grow")]);
    storageMocks.getObjectiveKeyResults.mockResolvedValue([
      { id: "k1", title: "ARR", status: "not_started", baseline: null, target: "1000000", currentValue: null, unit: "$" },
    ]);

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.krReferenceList[0]).toContain("Progress: no baseline yet");
    expect(ctx.krReferenceList[0]).toContain("Current: no baseline yet / Target: 1000000 $");
  });
});

describe("buildWorkspaceContext - INTERNAL INITIATIVE ID MAP", () => {
  it("lists each initiative as title, status and ID, and marks what the cap cut", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([]);
    storageMocks.getWorkspaceInitiatives.mockResolvedValue(
      Array.from({ length: 77 }, (_, i) => ({ id: `init-${i}`, title: `Initiative ${i}`, status: "in_progress" })),
    );

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.initiativeReferenceList).toHaveLength(75);
    expect(ctx.initiativeReferenceList[0]).toBe('"Initiative 0" → in_progress → init-0');
    expect(ctx.initiativeMapOmissions).toEqual([
      "(+2 more initiatives not listed - get_kr_details on a Key Result lists its initiatives with their IDs)",
    ]);
  });

  // Prod 2026-11-28: asked about "Finish UX and UI" and its Key Results, Pace
  // knew only the initiative's title and status and asked which plan it was in.
  it("names each initiative's Key Result with its ID, so Pace can call get_kr_details", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([]);
    storageMocks.getWorkspaceInitiatives.mockResolvedValue([
      { id: "init-1", title: "Finish UX and UI", status: "in_progress", keyResultIds: ["kr-9"], primaryKrTitle: "Signed pilots" },
    ]);

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(ctx.initiativeReferenceList[0]).toBe(
      '"Finish UX and UI" → in_progress → init-1 → Key Result "Signed pilots" [KR_ID:kr-9]',
    );
  });
});

describe("buildWorkspaceContext - knowledge omission marker (F2)", () => {
  it("passes the saved knowledge totals so memoryContext says how many rows it left out", async () => {
    storageMocks.getWorkspacePlans.mockResolvedValue([]);
    memoryMocks.recallKnowledgeAcrossIntegrations.mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({ integrationType: "notion", knowledgeKey: `db_${i}`, knowledgeValue: "v" })) as any,
    );
    memoryMocks.countKnowledgeByIntegration.mockResolvedValue({ notion: 18 });

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(memoryMocks.countKnowledgeByIntegration).toHaveBeenCalledWith({ workspaceId: WS_ID, userId: "u-1" });
    expect(ctx.memoryContext).toContain('- (13 more notion items saved: call recall_integration_knowledge with integrationType "notion" for the full list)');
  });
});

describe("buildWorkspaceContext - source conflicts (F2, R4)", () => {
  const conflict = (a: number, b: number) => ({
    sources: [
      { source: "linear", label: "Linear issues (not archived)", value: a, observedAt: new Date() },
      { source: "github", label: "PRs merged (last 7 days)", value: b, observedAt: new Date() },
    ],
  });
  beforeEach(() => {
    storageMocks.getWorkspacePlans.mockResolvedValue([]);
    conflictMocks.getSignalKrLinks.mockReset().mockResolvedValue([]);
    conflictMocks.loadKrSourceConflicts.mockReset().mockResolvedValue(new Map());
    conflictMocks.getKeyResultInWorkspace.mockReset().mockImplementation(async (id: string) => ({ id, title: `KR ${id}` }));
  });

  it.runIf(isCloud)("carries one line per conflicting KR, at most 3, from one confirmed feeds_value links query", async () => {
    const links = [{ id: "l1", keyResultId: "kr-1" }];
    conflictMocks.getSignalKrLinks.mockResolvedValue(links);
    conflictMocks.loadKrSourceConflicts.mockResolvedValue(
      new Map(["kr-1", "kr-2", "kr-3", "kr-4"].map((id) => [id, conflict(52, 40)])),
    );

    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");

    expect(conflictMocks.getSignalKrLinks).toHaveBeenCalledWith(WS_ID, { status: "confirmed", linkType: "feeds_value" });
    expect(conflictMocks.loadKrSourceConflicts).toHaveBeenCalledWith(WS_ID, links);
    expect(ctx.sourceConflicts).toEqual([
      '- "KR kr-1" (KR id kr-1): Linear issues (not archived) (linear) 52, PRs merged (last 7 days) (github) 40',
      '- "KR kr-2" (KR id kr-2): Linear issues (not archived) (linear) 52, PRs merged (last 7 days) (github) 40',
      '- "KR kr-3" (KR id kr-3): Linear issues (not archived) (linear) 52, PRs merged (last 7 days) (github) 40',
    ]);
  });

  it("is empty when no KR conflicts", async () => {
    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");
    expect(ctx.sourceConflicts).toEqual([]);
  });

  it("fails open: a loader error renders nothing and the turn continues", async () => {
    conflictMocks.getSignalKrLinks.mockRejectedValue(new Error("pool timeout"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = await buildWorkspaceContext(WS_ID, "u-1", "owner");
    expect(ctx.sourceConflicts).toEqual([]);
    expect(ctx.workspace).toBeTruthy();
    err.mockRestore();
  });
});
