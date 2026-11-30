import { isCloud } from "../../test-support/edition";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";

// Mock the schema imports (tables) — they're just symbols used as identifiers
// in the insert calls; we don't need them to actually do anything.
vi.mock("@shared/schema", async (importOriginal) => ({
  // The real module first (shared/roadmaps.ts, shared/tasks.ts and the task
  // storage read enums and tables at load), then the stubbed tables the writes assert on.
  ...(await importOriginal<typeof import("@shared/schema")>()),
  plans: { _table: "plans" },
  objectives: { _table: "objectives" },
  keyResults: { _table: "keyResults" },
  krRelationships: { _table: "krRelationships" },
  initiatives: { _table: "initiatives" },
  initiativeKrLinks: { _table: "initiativeKrLinks" },
}));

// Capture all tx.insert calls so tests can assert on the write sequence.
let insertCalls: Array<{ table: string; values: any }>;
let mockReturningResults: any[];

const buildTxMock = () => ({
  insert: (table: { _table: string }) => ({
    values: (data: any) => {
      insertCalls.push({ table: table._table, values: data });
      const result = mockReturningResults.shift() ?? { id: `auto_${insertCalls.length}` };
      return {
        returning: async () => [result],
      };
    },
  }),
});

// DB mock: transaction proxies a real tx-like object; select is a spy we
// override per-test to return whatever the scenario needs.
// NOTE: from server/lib/pace/, "../../db" resolves to server/db.ts.
vi.mock("../../db", () => ({
  db: {
    transaction: async (fn: any) => {
      const tx = buildTxMock();
      return fn(tx);
    },
    // Default: no overlapping plans. Individual tests override via
    // (dbMock.db as any).select = () => ({ from: () => ({ where: () => [...] }) })
    select: vi.fn(() => ({
      from: () => ({
        where: () => [],
      }),
    })),
  },
}));

// Storage: performCreateOkr calls getDefaultTeam and getPulseMessages outside the tx.
// NOTE: from server/lib/pace/, "../../storage" resolves to server/storage.ts.
vi.mock("../../storage", () => ({
  getDefaultTeam: vi.fn(async () => ({ id: "team_company", name: "Company", isDefault: true })),
  getPulseMessages: vi.fn(async () => []),
  // Phase 2 invite-team-member tool transitively imports these from storage.
  // We don't exercise the invite flow in these tests; stub to no-ops so the
  // module graph resolves without a real DB.
  getWorkspaceMembers: vi.fn(async () => []),
  getWorkspace: vi.fn(async () => ({ id: "ws_it", name: "IT Workspace" })),
  createAuditLog: vi.fn(async () => undefined),
  createAgentAction: vi.fn(async (data: any) => ({ id: "aa_stub", ...data })),
  createStrategicDecision: vi.fn(async (data: any) => ({ id: "dec_stub", ...data })),
  // Phase 3: external-action handlers call getIntegrationByType to short-circuit
  // when an integration is not connected.  Default to active so happy-path tests
  // pass without per-test setup; individual tests override via mockResolvedValueOnce.
  getIntegrationByType: vi.fn(async () => ({ status: "active" })),
  // Phase 4: read-tool handlers (get_plan_details, get_current_focus) call
  // these storage helpers. Default to null/empty so module graph resolves;
  // individual tests override via mockResolvedValueOnce.
  getPlan: vi.fn(async () => null),
  getTeam: vi.fn(async () => null),
  getPlanObjectives: vi.fn(async () => []),
  getObjectiveKeyResults: vi.fn(async () => []),
  getInitiativeCountsByPlan: vi.fn(async () => []),
  getInitiative: vi.fn(async () => null),
  getKeyResult: vi.fn(async () => null),
  getObjective: vi.fn(async () => null),
  getStrategyRoom: vi.fn(async () => null),
  // §9.4 GitHub read-tool handlers call these storage helpers.
  // Default to safe empties so the module graph resolves; tests override per-case.
  listActiveMappingsForWorkspace: vi.fn(async () => []),
  getGithubInstallationByWorkspace: vi.fn(async () => null),
  getGithubInstallationByInstallationId: vi.fn(async () => null),
  getMappingsForInitiative: vi.fn(async () => []),
  getActiveMappingsForInitiative: vi.fn(async () => []),
}));

// §9.4 GitHub client mock — handlers import from ../../integrations/github-app/client
// (which from server/lib/pace/ resolves to server/lib/integrations/github-app/client).
// NOTE: from server/lib/pace/, "../integrations/github-app/client" is the same path
// the handlers use (relative from server/lib/pace/handlers/ → ../../integrations/...).
vi.mock("../integrations/github-app/client", () => ({
  searchPrs: vi.fn(async () => []),
  listInstallationRepos: vi.fn(async () => []),
  listOpenPrs: vi.fn(async () => []),
  listCommits: vi.fn(async () => []),
}));

// Phase 4: search_slack_channels handler decrypts integration credentials.
// Stub so the module graph resolves without exercising real AES-GCM.
// NOTE: from server/lib/pace/, "../integrations/oauth-helpers" resolves to
// server/lib/integrations/oauth-helpers.ts (the path the handler imports).
vi.mock("../integrations/oauth-helpers", () => ({
  decryptCredentials: vi.fn(() => ({ access_token: "tok_stub" })),
}));
// The Jira and Linear search handlers ask for credentials that are valid right
// now (renewed when about to expire). Stub that the same way.
vi.mock("../integrations/fresh-credentials", () => ({
  getFreshCredentials: vi.fn(async () => ({ access_token: "tok_stub" })),
}));

// Phase 2 invite-team-member tool transitively imports auth helpers.
// auth.ts blows up at module load when JWT_SECRET isn't set in the env, so
// stub the helpers and bypass that boot guard.
vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));

// Phase 2 invite-team-member tool also transitively imports the email helpers.
// Stub them so no real Resend call goes out under test.
vi.mock("../email", () => ({
  sendEmail: vi.fn(async () => true),
}));
vi.mock("../email-templates", () => ({
  renderInvitationEmail: vi.fn(() => "<p>stub</p>"),
}));

// NOTE: from server/lib/pace/, these are siblings under server/lib/.
vi.mock("../strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

vi.mock("../teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn(async () => "team_company"),
  TeamAccessError: class extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
    }
  },
}));

// ---- imports come AFTER vi.mock calls ----
import { runToolLoop } from "./tool-loop";
import { paceTools, paceToolSchemas } from "./tools";
import type { ToolContext, AnyPaceTool } from "./tools/types";
import { db as dbMock } from "../../db";
import { createWorkflowEventBus } from "./workflow-event-bus";
import { planWorkflowTool } from "./tools/plan-workflow";
import { updateStepTool } from "./tools/update-step";
// §9.4: GitHub client mock fns — imported so tests can set per-case return values.
import * as githubClient from "../integrations/github-app/client";

function makeMsg(
  content: Anthropic.ContentBlock[],
  stop: Anthropic.Message["stop_reason"],
): Anthropic.Message {
  return {
    id: "m",
    type: "message",
    role: "assistant",
    content,
    model: "claude-sonnet-4-6",
    stop_reason: stop,
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
  } as Anthropic.Message;
}

const ctx: ToolContext = {
  workspaceId: "ws_it",
  userId: "u_it",
  userRole: "owner",
  conversationId: "c_it",
  auditActor: { userId: "u_it" },
};

describe("tool-loop integration — full flow via mocked Anthropic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertCalls = [];
    mockReturningResults = [];

    // Reset the db select mock to the no-overlap default after clearAllMocks.
    (dbMock as any).select = vi.fn(() => ({
      from: () => ({
        where: () => [],
      }),
    }));
  });

  it("check_plan_overlap -> create_okr -> text produces DB writes in order", async () => {
    // Pre-populate returning results for the 3 tx inserts: plan, objective, KR.
    mockReturningResults = [
      {
        id: "plan_it",
        name: "Integration OKR",
        workspaceId: "ws_it",
        ownerId: "u_it",
        teamId: "team_company",
        status: "active",
      },
      { id: "obj_it", title: "Integration OKR", ownerId: "u_it" },
      { id: "kr_0" },
    ];

    const mockClient = {
      messages: {
        create: vi.fn()
          // Turn 1: model calls check_plan_overlap
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu1",
                  name: "check_plan_overlap",
                  input: {
                    teamId: "team_company",
                    startDate: "2026-04-01",
                    endDate: "2026-06-30",
                  },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 2: model sees no overlap, decides to create the OKR
          .mockResolvedValueOnce(
            makeMsg(
              [
                { type: "text", text: "No overlaps. Creating." },
                {
                  type: "tool_use",
                  id: "tu2",
                  name: "create_okr",
                  input: {
                    objective: { title: "Integration OKR" },
                    keyResults: [
                      { title: "KR A", target: 100, baseline: 0, unit: "count" },
                    ],
                  },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 3: model confirms creation with final text
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Done. Plan plan_it created." }],
              "end_turn",
            ),
          ),
      },
    } as unknown as Anthropic;

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "create q2 growth okrs" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    // Loop ran 2 iterations (one per tool call turn).
    expect(result.iterations).toBe(2);
    // Both tools were called in order.
    expect(result.toolCallsExecuted.map((c) => c.name)).toEqual([
      "check_plan_overlap",
      "create_okr",
    ]);

    // create_okr output should surface the planId from the tx insert.
    const createOutput = result.toolCallsExecuted[1].output as any;
    expect(createOutput.planId).toBe("plan_it");

    // Final text echoes the plan ID.
    expect(result.finalText).toContain("plan_it");

    // Verify the correct tx inserts fired in order (Patch #12 verification).
    expect(insertCalls.map((c) => c.table)).toEqual([
      "plans",
      "objectives",
      "keyResults",
    ]);
  });

  it("check_plan_overlap returning hits surfaces them in the next model call", async () => {
    // Override the db.select mock to return an overlap hit.
    (dbMock as any).select = () => ({
      from: () => ({
        where: () => [
          {
            id: "p_existing",
            name: "Existing Q2 Plan",
            timePeriodStart: "2026-04-01",
            timePeriodEnd: "2026-06-30",
          },
        ],
      }),
    });

    const mockClient = {
      messages: {
        create: vi.fn()
          // Turn 1: model calls check_plan_overlap
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu1",
                  name: "check_plan_overlap",
                  input: {
                    teamId: "team_company",
                    startDate: "2026-04-01",
                    endDate: "2026-06-30",
                  },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 2: model sees the overlap and surfaces it to the user.
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "text",
                  text: "There's already a plan called 'Existing Q2 Plan' — want me to add KRs to that one instead?",
                },
              ],
              "end_turn",
            ),
          ),
      },
    } as unknown as Anthropic;

    const result = await runToolLoop({
      client: mockClient,
      model: "claude-sonnet-4-6",
      system: "",
      initialMessages: [{ role: "user", content: "create q2 plan" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    // Final response surfaces the existing plan name.
    expect(result.finalText).toContain("Existing Q2 Plan");

    // Verify the second model call received a tool_result containing the overlap.
    const secondCallArgs = (mockClient.messages.create as any).mock.calls[1][0];
    const userMsgContent =
      secondCallArgs.messages[secondCallArgs.messages.length - 1].content;
    const toolResult = userMsgContent.find((c: any) => c.type === "tool_result");
    expect(toolResult).toBeDefined();
    expect(toolResult.content).toContain("Existing Q2 Plan");
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Phase 3: External-action tool happy-path tests (5 tools)
  // ──────────────────────────────────────────────────────────────────────────

  it.runIf(isCloud)("jira_create_issues → proposed sentinel via createAgentAction stub", async () => {
    const mockClient = {
      messages: {
        create: vi.fn()
          // Turn 1: model emits a tool_use for jira_create_issues
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_j1",
                name: "jira_create_issues",
                input: {
                  projectKey: "PROD",
                  issues: [{ summary: "Wire metrics" }, { summary: "Add scrape" }],
                },
              }],
              "tool_use",
            ),
          )
          // Turn 2: final text reply
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Proposed two Jira issues in PROD. Approve in the card below." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "Create 2 Jira issues in PROD: wire metrics, add scrape" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("jira_create_issues");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "proposed",
      agentActionId: "aa_stub",
      summary: expect.stringContaining("Jira"),
    });
  });

  it.runIf(isCloud)("linear_create_issues → proposed sentinel via createAgentAction stub", async () => {
    const mockClient = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_l1",
                name: "linear_create_issues",
                input: {
                  teamId: "team_ENG",
                  issues: [{ title: "Wire metrics" }],
                },
              }],
              "tool_use",
            ),
          )
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Proposed one Linear issue in team_ENG. Approve below." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "Create a Linear issue in ENG team" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("linear_create_issues");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "proposed",
      agentActionId: "aa_stub",
      summary: expect.stringContaining("Linear"),
    });
  });

  it.runIf(isCloud)("clickup_create_tasks → proposed sentinel via createAgentAction stub", async () => {
    const mockClient = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_c1",
                name: "clickup_create_tasks",
                input: {
                  listId: "list_1",
                  tasks: [{ name: "Ship metrics" }],
                },
              }],
              "tool_use",
            ),
          )
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Proposed one ClickUp task in list_1. Approve below." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "Create a ClickUp task in list_1" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("clickup_create_tasks");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "proposed",
      agentActionId: "aa_stub",
      summary: expect.stringContaining("ClickUp"),
    });
  });

  it.runIf(isCloud)("slack_send_message → proposed sentinel via createAgentAction stub", async () => {
    const mockClient = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_sm1",
                name: "slack_send_message",
                input: {
                  channel: "C04ABCD1234",
                  text: "Weekly check-in time.",
                },
              }],
              "tool_use",
            ),
          )
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Proposed a Slack message to C04ABCD1234. Approve below." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "Post a weekly check-in to #general" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("slack_send_message");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "proposed",
      agentActionId: "aa_stub",
      summary: expect.stringContaining("Slack"),
    });
  });

  it.runIf(isCloud)("slack_send_dm → proposed sentinel via createAgentAction stub", async () => {
    const mockClient = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_sdm1",
                name: "slack_send_dm",
                input: {
                  userId: "U04ABCD1234",
                  text: "Friendly nudge.",
                },
              }],
              "tool_use",
            ),
          )
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Proposed a Slack DM to U04ABCD1234. Approve below." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "DM Dana a nudge" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("slack_send_dm");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "proposed",
      agentActionId: "aa_stub",
      summary: expect.stringContaining("Slack DM"),
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Phase 3: Unavailable sentinel — integration not connected
  // ──────────────────────────────────────────────────────────────────────────

  it.runIf(isCloud)("slack_send_dm returns unavailable sentinel when slack is not connected", async () => {
    // Override the default 'active' integration mock for this test only.
    const storage = await import("../../storage");
    (storage.getIntegrationByType as any).mockResolvedValueOnce(null);

    const mockClient = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_dm_off",
                name: "slack_send_dm",
                input: { userId: "U1", text: "hi" },
              }],
              "tool_use",
            ),
          )
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Slack isn't connected — let me know once it is." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      system: "",
      initialMessages: [{ role: "user", content: "DM @dana" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
      model: "claude-sonnet-4-6",
      maxIterations: 4,
    });

    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "unavailable",
      summary: expect.stringContaining("Slack is not connected"),
    });

    // No agent_action row was created — the handler short-circuited before
    // createAgentAction because getIntegrationByType returned null.
    expect(storage.getIntegrationByType).toHaveBeenCalledWith(ctx.workspaceId, "slack");
  });
});

// ──────────────────────────────────────────────────────────────────────────
// Phase 4: read-tool integration tests (end-to-end through runToolLoop)
//
// Each test proves: mocked Anthropic emits a tool_use → loop runs the handler
// → result flows back as tool_result → Anthropic's next call synthesizes a
// response. Read tools surface { status: "ok" | "not_found" | "unavailable" }
// — they MUST NOT push a `proposed` sentinel (that's the Phase 3 contract).
// ──────────────────────────────────────────────────────────────────────────
describe("Phase 4 read tools — end-to-end through runToolLoop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("get_plan_details: tool_use → run handler → tool_result → final assistant text", async () => {
    const storage = await import("../../storage");
    // Mock fixture mirrors Drizzle plan row shape: the handler reads
    // `plan.timePeriodStart`/`timePeriodEnd` (legacy schema naming), NOT
    // `startDate`/`endDate`.
    (storage.getPlan as any).mockResolvedValueOnce({
      id: "p_1",
      name: "Q3 Plans",
      description: null,
      status: "active",
      timePeriodStart: "2026-07-01",
      timePeriodEnd: "2026-09-30",
      teamId: null,
      parentPlanId: null,
      workspaceId: "ws_it",
    });
    (storage.getPlanObjectives as any).mockResolvedValueOnce([]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValueOnce([]);

    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_p4_1", name: "get_plan_details", input: { planId: "p_1" } }],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Q3 Plans is active with 0 objectives so far." }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "tell me about plan p_1" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    expect(result.finalText).toContain("Q3 Plans");
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("get_plan_details");
    // Handler returned the data through to the loop's call record.
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "ok",
      data: { id: "p_1", name: "Q3 Plans", startDate: "2026-07-01", endDate: "2026-09-30" },
    });

    // Tool_result was injected back into the second Anthropic call.
    const secondCallArgs = (mockAnthropic.messages.create as any).mock.calls[1][0];
    const userMsgContent =
      secondCallArgs.messages[secondCallArgs.messages.length - 1].content;
    const toolResult = userMsgContent.find((c: any) => c.type === "tool_result");
    expect(toolResult).toBeDefined();
    expect(toolResult.content).toContain("Q3 Plans");
  });

  it.runIf(isCloud)("search_slack_channels: missing_scope returns unavailable sentinel", async () => {
    const storage = await import("../../storage");
    (storage.getIntegrationByType as any).mockResolvedValueOnce({
      status: "active",
      credentials: "encrypted-stub",
      configuration: {},
    });

    // Slack returns HTTP 200 with `{ok: false, error: "missing_scope"}` — the
    // body-error guard turns that into an `unavailable` sentinel.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: false, error: "missing_scope" }), { status: 200 }),
    );

    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_p4_2", name: "search_slack_channels", input: { query: "alerts" } }],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Slack permissions need refreshing." }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "find #alerts" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("search_slack_channels");
    expect(result.toolCallsExecuted[0].output).toMatchObject({ status: "unavailable" });

    fetchSpy.mockRestore();
  });

  it("get_current_focus on a list page returns kind:'none'", async () => {
    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_p4_3", name: "get_current_focus", input: {} }],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Which initiative did you mean?" }],
            "end_turn",
          )),
      },
    };

    // pageContext.pathname = "/initiatives" (list page) doesn't match any
    // route pattern — handler returns `{kind: "none", id: null, ...}`.
    const ctxWithListPage = {
      ...ctx,
      pageContext: { pathname: "/initiatives" },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "what's blocked here" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx: ctxWithListPage,
    });

    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("get_current_focus");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "ok",
      data: { kind: "none", id: null },
    });
  });

  it("read tool result does NOT push a proposedAction (contract distinct from Phase 3)", async () => {
    const storage = await import("../../storage");
    (storage.getPlan as any).mockResolvedValueOnce({
      id: "p_1",
      name: "Q3",
      description: null,
      status: "active",
      timePeriodStart: null,
      timePeriodEnd: null,
      teamId: null,
      parentPlanId: null,
      workspaceId: "ws_it",
    });
    (storage.getPlanObjectives as any).mockResolvedValueOnce([]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValueOnce([]);

    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_p4_4", name: "get_plan_details", input: { planId: "p_1" } }],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Plan summary" }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "summary" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    // The read tool's output uses `ok`/`not_found`/`unavailable` — never the
    // Phase 3 `proposed` sentinel. This is the load-bearing contract: pulse.ts
    // routes read-tool outputs through tool_result content blocks ONLY, never
    // through the createdResults / proposedAction surfacing path.
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].output).not.toMatchObject({ status: "proposed" });
    expect(result.toolCallsExecuted[0].output).toMatchObject({ status: "ok" });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // §9.4 GitHub read-tool loop integration tests
  // ──────────────────────────────────────────────────────────────────────────

  it("§9.4 get_initiative_github_activity: tool_use → handler → tool_result → final text", async () => {
    const storage = await import("../../storage");

    // Arrange: initiative owned by this workspace.
    (storage.getInitiative as any).mockResolvedValueOnce({
      id: "init_it",
      workspaceId: "ws_it",
      title: "Auth Refactor",
    });

    // Connected-check (parity with the other 3 GitHub read tools, commit
    // 16501de): the handler requires a live GitHub installation for the
    // workspace before fetching any activity. Without this the handler
    // short-circuits to `unavailable` (and never consumes the searchPrs
    // mock below, leaking it into the next test).
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValueOnce({
      id: "inst_it",
      workspaceId: "ws_it",
      installationId: "inst_it",
    });

    // One active mapping for init_it → acme/auth.
    (storage.getMappingsForInitiative as any).mockResolvedValueOnce([
      {
        initiativeId: "init_it",
        installationId: "inst_it",
        repoFullName: "acme/auth",
        branchPattern: null,
        mappingSource: "manual",
        status: "active",
        confidence: null,
      },
    ]);

    // §17.1 auth boundary: installation's real repo set includes acme/auth.
    (githubClient.listInstallationRepos as any).mockResolvedValueOnce([
      { id: 1, full_name: "acme/auth", private: true, default_branch: "main" },
    ]);

    // No open PRs for velocity counts.
    (githubClient.listOpenPrs as any).mockResolvedValueOnce([]);

    // One merged PR surfaced in recentPrs.
    const mergedPr = {
      number: 42,
      repo: "acme/auth",
      title: "Add refresh-token rotation",
      state: "merged" as const,
      authorLogin: "alice",
      authorName: "Alice",
      draft: false,
      reviewDecision: "approved" as const,
      createdAt: "2026-05-20T10:00:00Z",
      updatedAt: "2026-05-21T12:00:00Z",
      mergedAt: "2026-05-21T12:00:00Z",
      url: "https://github.com/acme/auth/pull/42",
    };
    (githubClient.searchPrs as any).mockResolvedValueOnce([mergedPr]);

    // Two commits in the window.
    (githubClient.listCommits as any).mockResolvedValueOnce([
      {
        sha: "abc123",
        repo: "acme/auth",
        message: "rotate refresh tokens",
        authorLogin: "alice",
        authorName: "Alice",
        committedAt: "2026-05-21T11:00:00Z",
        url: "https://github.com/acme/auth/commit/abc123",
      },
    ]);

    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [{
              type: "tool_use",
              id: "tu_gh_act_1",
              name: "get_initiative_github_activity",
              input: { initiativeId: "init_it" },
            }],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Auth Refactor shipped PR #42: Add refresh-token rotation." }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "what shipped for init_it?" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    // Loop completed with one tool call and final text.
    expect(result.toolCallsExecuted).toHaveLength(1);
    expect(result.toolCallsExecuted[0].name).toBe("get_initiative_github_activity");

    // Handler ran successfully and returned the merged PR in recentPrs.
    const output = result.toolCallsExecuted[0].output as any;
    expect(output.status).toBe("ok");
    expect(output.data.initiativeId).toBe("init_it");
    expect(output.data.initiativeTitle).toBe("Auth Refactor");
    expect(output.data.recentPrs).toHaveLength(1);
    expect(output.data.recentPrs[0].title).toBe("Add refresh-token rotation");

    // Final text is the mocked synthesis from turn 2.
    expect(result.finalText).toContain("Auth Refactor");
    expect(result.finalText).toContain("refresh-token rotation");

    // Tool_result was injected back into the second Anthropic call.
    const secondCallArgs = (mockAnthropic.messages.create as any).mock.calls[1][0];
    const userMsgContent =
      secondCallArgs.messages[secondCallArgs.messages.length - 1].content;
    const toolResult = userMsgContent.find((c: any) => c.type === "tool_result");
    expect(toolResult).toBeDefined();
    expect(toolResult.content).toContain("Auth Refactor");
  });

  it("§9.4 parallel search_github_prs + search_linear_issues: both dispatched and returned ok/unavailable", async () => {
    const storage = await import("../../storage");

    // Arrange GitHub side.
    (storage.getGithubInstallationByWorkspace as any).mockResolvedValueOnce({
      id: "inst_par",
      workspaceId: "ws_it",
      installationId: "inst_par",
    });
    (storage.listActiveMappingsForWorkspace as any).mockResolvedValueOnce([
      {
        initiativeId: "init_par",
        installationId: "inst_par",
        repoFullName: "acme/auth",
        branchPattern: null,
        mappingSource: "manual",
        status: "active",
        confidence: null,
      },
    ]);
    // Auth boundary: installation has acme/auth in its real repo set.
    (githubClient.listInstallationRepos as any).mockResolvedValueOnce([
      { id: 1, full_name: "acme/auth", private: true, default_branch: "main" },
    ]);
    // One open PR returned by searchPrs.
    (githubClient.searchPrs as any).mockResolvedValueOnce([
      {
        number: 7,
        repo: "acme/auth",
        title: "Add PKCE support",
        state: "open" as const,
        authorLogin: "bob",
        authorName: "Bob",
        draft: false,
        reviewDecision: null,
        createdAt: "2026-05-22T09:00:00Z",
        updatedAt: "2026-05-22T09:00:00Z",
        mergedAt: null,
        url: "https://github.com/acme/auth/pull/7",
      },
    ]);

    // Arrange Linear side: getIntegrationByType already defaults to `{ status: "active" }`
    // from the top-of-file vi.mock factory (see Phase 3 comment at line ~64).
    // getFreshCredentials already defaults to `{ access_token: "tok_stub" }` (top of file).
    // Stub the Linear GraphQL fetch to return one issue. A text query goes to
    // Linear's searchIssues field, so the stub answers in that shape.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            searchIssues: {
              nodes: [
                {
                  id: "lin_1",
                  identifier: "ENG-101",
                  title: "Fix token expiry",
                  state: { name: "In Progress" },
                  assignee: { name: "Carol" },
                  priority: 2,
                  updatedAt: "2026-05-22T08:00:00Z",
                  url: "https://linear.app/issue/ENG-101",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    // Anthropic turn 1: two tool_use blocks in the SAME message (parallel fan-out).
    const mockAnthropic = {
      messages: {
        create: vi.fn()
          .mockResolvedValueOnce(makeMsg(
            [
              {
                type: "tool_use",
                id: "tu_gh_par",
                name: "search_github_prs",
                input: { state: "open" },
              },
              {
                type: "tool_use",
                id: "tu_lin_par",
                name: "search_linear_issues",
                input: { query: "token" },
              },
            ],
            "tool_use",
          ))
          .mockResolvedValueOnce(makeMsg(
            [{ type: "text", text: "Found 1 open GitHub PR and 1 Linear issue about token handling." }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "what token work is in flight?" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx,
    });

    // Both tools were dispatched by the loop in a single iteration.
    expect(result.toolCallsExecuted).toHaveLength(2);
    const ghCall = result.toolCallsExecuted.find((c) => c.name === "search_github_prs");
    const linCall = result.toolCallsExecuted.find((c) => c.name === "search_linear_issues");
    expect(ghCall).toBeDefined();
    expect(linCall).toBeDefined();

    // GitHub returned ok with the PKCE PR.
    expect((ghCall!.output as any).status).toBe("ok");
    expect((ghCall!.output as any).data).toHaveLength(1);
    expect((ghCall!.output as any).data[0].title).toBe("Add PKCE support");

    // Linear returned ok with the one issue.
    expect((linCall!.output as any).status).toBe("ok");
    expect((linCall!.output as any).data).toHaveLength(1);
    expect((linCall!.output as any).data[0].identifier).toBe("ENG-101");

    // Final text is the mocked turn-2 synthesis.
    expect(result.finalText).toContain("GitHub PR");
    expect(result.finalText).toContain("Linear issue");

    fetchSpy.mockRestore();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// Bucket 2 (Task 12): full multi-step workflow integration coverage
//
// Real handlers from Tasks 3 + 4 (handlePlanWorkflow + handleUpdateStep) wire
// against a real WorkflowEventBus. The data + external tools (get_drift_findings,
// get_kr_details, slack_send_dm) are stubbed at the registry level so we can
// script Anthropic responses and assert on the bus event sequence end-to-end.
// ──────────────────────────────────────────────────────────────────────────

interface CapturedEvent {
  event: string;
  data: any;
}

// Mini stub builder for non-meta tools that don't need real handlers in these
// scenarios. The data flowing through tool_result is controlled per-test.
function makeStubTool(
  name: string,
  handler: (input: any, ctx: ToolContext) => unknown | Promise<unknown>,
  opts: { parallelSafe?: boolean } = {},
): AnyPaceTool {
  return {
    name,
    description: `stub:${name}`,
    inputSchema: { type: "object", properties: {} } as any,
    parallelSafe: opts.parallelSafe ?? true,
    handler,
  } as AnyPaceTool;
}

function makeStubSchema(name: string): Anthropic.Tool {
  return {
    name,
    description: `stub:${name}`,
    input_schema: { type: "object", properties: {} } as any,
  };
}

describe("Bucket 2 — full multi-step workflow integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scenario 1: 4-step investigate-drift workflow drives bus events end-to-end", async () => {
    // Real bus captures everything the bus would emit to the SSE stream.
    const captured: CapturedEvent[] = [];
    const bus = createWorkflowEventBus((event, data) => {
      captured.push({ event, data });
    });

    // Build a mini registry: real plan_workflow + update_step, stubbed data + slack tools.
    const getDriftFindingsStub = makeStubTool(
      "get_drift_findings",
      async () => ({
        status: "ok",
        data: {
          findings: [
            { krId: "kr-stale-1", severity: "high", reason: "no check-ins for 14 days" },
            { krId: "kr-stale-2", severity: "medium", reason: "behind pace" },
          ],
        },
      }),
    );
    const getKrDetailsStub = makeStubTool(
      "get_kr_details",
      async () => ({
        status: "ok",
        data: {
          id: "kr-stale-1",
          title: "Stale KR",
          owner: { id: "u_owner", name: "Owner Name" },
          currentValue: 10,
          target: 100,
          lastCheckinAt: "2026-05-01T00:00:00Z",
        },
      }),
    );
    const slackSendDmStub = makeStubTool(
      "slack_send_dm",
      async () => ({
        status: "proposed",
        agentActionId: "aa-1",
        summary: "Slack DM to KR owner",
      }),
      { parallelSafe: false },
    );

    const registry: AnyPaceTool[] = [
      planWorkflowTool as AnyPaceTool,
      updateStepTool as AnyPaceTool,
      getDriftFindingsStub,
      getKrDetailsStub,
      slackSendDmStub,
    ];
    const schemas: Anthropic.Tool[] = [
      {
        name: planWorkflowTool.name,
        description: planWorkflowTool.description,
        input_schema: planWorkflowTool.inputSchema,
      },
      {
        name: updateStepTool.name,
        description: updateStepTool.description,
        input_schema: updateStepTool.inputSchema,
      },
      makeStubSchema("get_drift_findings"),
      makeStubSchema("get_kr_details"),
      makeStubSchema("slack_send_dm"),
    ];

    // 8 scripted Anthropic turns from spec.
    const mockClient = {
      messages: {
        create: vi.fn()
          // Turn 1: plan the 4-step workflow
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_pw",
                name: "plan_workflow",
                input: {
                  goal: "Investigate drift findings for the strategy plan",
                  steps: [
                    { id: "step-1", label: "Pull drift findings for plan" },
                    { id: "step-2", label: "Inspect the stale KR detail" },
                    { id: "step-3", label: "Draft a corrective Slack DM" },
                    { id: "step-4", label: "Summarize findings for user" },
                  ],
                },
              }],
              "tool_use",
            ),
          )
          // Turn 2: mark step-1 in_progress + fetch drift findings
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us1ip",
                  name: "update_step",
                  input: { stepId: "step-1", status: "in_progress" },
                },
                {
                  type: "tool_use",
                  id: "tu_drift",
                  name: "get_drift_findings",
                  input: { planId: "plan-1" },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 3: complete step-1 + start step-2
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us1c",
                  name: "update_step",
                  input: { stepId: "step-1", status: "completed" },
                },
                {
                  type: "tool_use",
                  id: "tu_us2ip",
                  name: "update_step",
                  input: { stepId: "step-2", status: "in_progress" },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 4: fetch KR detail
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_kr",
                name: "get_kr_details",
                input: { krId: "kr-stale-1" },
              }],
              "tool_use",
            ),
          )
          // Turn 5: complete step-2 + start step-3
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us2c",
                  name: "update_step",
                  input: { stepId: "step-2", status: "completed" },
                },
                {
                  type: "tool_use",
                  id: "tu_us3ip",
                  name: "update_step",
                  input: { stepId: "step-3", status: "in_progress" },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 6: propose Slack DM (sentinel)
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_dm",
                name: "slack_send_dm",
                input: { userId: "U_OWNER", text: "Friendly nudge — your KR is stale." },
              }],
              "tool_use",
            ),
          )
          // Turn 7: complete step-3 + start step-4 + complete step-4 in one batch
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us3c",
                  name: "update_step",
                  input: { stepId: "step-3", status: "completed" },
                },
                {
                  type: "tool_use",
                  id: "tu_us4ip",
                  name: "update_step",
                  input: { stepId: "step-4", status: "in_progress" },
                },
                {
                  type: "tool_use",
                  id: "tu_us4c",
                  name: "update_step",
                  input: { stepId: "step-4", status: "completed" },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 8: final assistant text
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "text",
                text: "Investigated 2 findings, drafted 1 corrective action.",
              }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "investigate drift on plan-1" }],
      tools: schemas,
      toolRegistry: registry,
      ctx: { ...ctx, events: bus },
      maxIterations: 20,
    });

    // Final text contains the synthesized summary.
    expect(result.finalText).toContain("Investigated 2 findings");

    // workflow_planned fires exactly once.
    const planned = captured.filter((c) => c.event === "workflow_planned");
    expect(planned).toHaveLength(1);
    expect(planned[0].data).toMatchObject({
      goal: "Investigate drift findings for the strategy plan",
    });
    expect(planned[0].data.steps).toHaveLength(4);

    // step_updated fires at least 8 times (4 in_progress + 4 completed).
    const stepUpdates = captured.filter((c) => c.event === "step_updated");
    expect(stepUpdates.length).toBeGreaterThanOrEqual(8);

    // All 4 stepIds appear across the step_updated events.
    const stepIdsSeen = new Set(stepUpdates.map((c) => c.data.stepId));
    expect(stepIdsSeen.has("step-1")).toBe(true);
    expect(stepIdsSeen.has("step-2")).toBe(true);
    expect(stepIdsSeen.has("step-3")).toBe(true);
    expect(stepIdsSeen.has("step-4")).toBe(true);

    // proposed_action fires at least once (slack_send_dm sentinel detection in
    // runToolLoop fires onProposedAction, which the bus writes).
    const proposed = captured.filter((c) => c.event === "proposed_action");
    expect(proposed.length).toBeGreaterThanOrEqual(1);
    expect(proposed[0].data).toMatchObject({
      agentActionId: "aa-1",
      summary: "Slack DM to KR owner",
      kind: "slack_send_dm",
    });

    // Loop survived all 7 tool-use turns + ended cleanly on turn 8.
    expect(result.stopReason).toBe("end_turn");
    expect(result.hitIterationCap).toBe(false);
  });

  it("scenario 2: model skips update_step(completed) for step-2 — loop survives", async () => {
    // The model omits the step-2 → completed transition entirely. The runToolLoop
    // is content-agnostic about whether the model marks every transition; the
    // inference layer (Task 14 frontend recovery heuristic) is the one that
    // patches the gap. This integration test proves the loop layer doesn't
    // crash or short-circuit when a transition is missing.
    const captured: CapturedEvent[] = [];
    const bus = createWorkflowEventBus((event, data) => {
      captured.push({ event, data });
    });

    const noopReadStub = makeStubTool(
      "noop_read",
      async () => ({ status: "ok", data: { ok: true } }),
    );

    const registry: AnyPaceTool[] = [
      planWorkflowTool as AnyPaceTool,
      updateStepTool as AnyPaceTool,
      noopReadStub,
    ];
    const schemas: Anthropic.Tool[] = [
      {
        name: planWorkflowTool.name,
        description: planWorkflowTool.description,
        input_schema: planWorkflowTool.inputSchema,
      },
      {
        name: updateStepTool.name,
        description: updateStepTool.description,
        input_schema: updateStepTool.inputSchema,
      },
      makeStubSchema("noop_read"),
    ];

    const mockClient = {
      messages: {
        create: vi.fn()
          // Turn 1: plan 3-step workflow
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_pw",
                name: "plan_workflow",
                input: {
                  goal: "Three step workflow with a skipped completion",
                  steps: [
                    { id: "step-1", label: "First step label" },
                    { id: "step-2", label: "Second step label" },
                    { id: "step-3", label: "Third step label" },
                  ],
                },
              }],
              "tool_use",
            ),
          )
          // Turn 2: step-1 in_progress + step-1 completed in one batch
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us1ip",
                  name: "update_step",
                  input: { stepId: "step-1", status: "in_progress" },
                },
                {
                  type: "tool_use",
                  id: "tu_us1c",
                  name: "update_step",
                  input: { stepId: "step-1", status: "completed" },
                },
              ],
              "tool_use",
            ),
          )
          // Turn 3: step-2 in_progress + a real tool call (noop_read)
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_us2ip",
                  name: "update_step",
                  input: { stepId: "step-2", status: "in_progress" },
                },
                {
                  type: "tool_use",
                  id: "tu_read",
                  name: "noop_read",
                  input: {},
                },
              ],
              "tool_use",
            ),
          )
          // Turn 4: model SKIPS step-2 completed → jumps to step-3 in_progress
          .mockResolvedValueOnce(
            makeMsg(
              [{
                type: "tool_use",
                id: "tu_us3ip",
                name: "update_step",
                input: { stepId: "step-3", status: "in_progress" },
              }],
              "tool_use",
            ),
          )
          // Turn 5: end_turn
          .mockResolvedValueOnce(
            makeMsg(
              [{ type: "text", text: "Done." }],
              "end_turn",
            ),
          ),
      },
    };

    const result = await runToolLoop({
      client: mockClient as any,
      model: "claude-sonnet-4-6",
      system: "test",
      initialMessages: [{ role: "user", content: "run the 3-step workflow" }],
      tools: schemas,
      toolRegistry: registry,
      ctx: { ...ctx, events: bus },
      maxIterations: 20,
    });

    // Loop didn't crash and ended cleanly.
    expect(result.stopReason).toBe("end_turn");
    expect(result.hitIterationCap).toBe(false);
    expect(result.finalText).toContain("Done");

    // Both step-2 in_progress AND step-3 in_progress events fired (proving the
    // loop did not abort when step-2's completion was skipped).
    const stepUpdates = captured.filter((c) => c.event === "step_updated");
    const step2InProgress = stepUpdates.find(
      (c) => c.data.stepId === "step-2" && c.data.status === "in_progress",
    );
    const step3InProgress = stepUpdates.find(
      (c) => c.data.stepId === "step-3" && c.data.status === "in_progress",
    );
    expect(step2InProgress).toBeDefined();
    expect(step3InProgress).toBeDefined();

    // step-2 completed was NOT emitted by this layer — the frontend recovery
    // heuristic (Task 14) is responsible for inferring it. This test asserts
    // the loop layer's contract: it does not synthesize transitions the model
    // omitted.
    const step2Completed = stepUpdates.find(
      (c) => c.data.stepId === "step-2" && c.data.status === "completed",
    );
    expect(step2Completed).toBeUndefined();
  });
});
