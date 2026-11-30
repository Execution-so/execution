import { describe, it, expect, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";

// Mock chain: schema → db → storage → auth/email → strategy graph + integrations.
// Goal: load runToolLoop + paceTools without booting the real DB / auth / email
// layer. Relative paths assume this file lives at top-level `server/` per the
// Phase 4 convention used by `server/pulse-system-prompt-shape.test.ts`.

vi.mock("@shared/schema", async (importOriginal) => ({
  // The real module first (shared/roadmaps.ts and shared/tasks.ts read enums at load), then the stubbed tables.
  ...(await importOriginal<typeof import("@shared/schema")>()),
  plans: { _table: "plans" },
  objectives: { _table: "objectives" },
  keyResults: { _table: "keyResults" },
  krRelationships: { _table: "krRelationships" },
  initiatives: { _table: "initiatives" },
  initiativeKrLinks: { _table: "initiativeKrLinks" },
}));

vi.mock("./db", () => ({
  db: {
    transaction: async (fn: any) => fn({ insert: vi.fn() }),
    select: vi.fn(() => ({ from: () => ({ where: () => [] }) })),
  },
}));

// Storage mock: keep the surface aligned with `tool-loop.integration.test.ts`
// so the module graph resolves cleanly. Individual fields are overridden per
// test via `mockResolvedValue` / `mockResolvedValueOnce`.
vi.mock("./storage", () => ({
  getDefaultTeam: vi.fn(async () => ({ id: "team_company", name: "Company", isDefault: true })),
  getWorkspaceMembers: vi.fn(async () => []),
  getWorkspace: vi.fn(async () => ({ id: "ws_it", name: "IT Workspace" })),
  createAuditLog: vi.fn(async () => undefined),
  createAgentAction: vi.fn(async (data: any) => ({ id: "aa_stub", ...data })),
  createStrategicDecision: vi.fn(async (data: any) => ({ id: "dec_stub", ...data })),
  getIntegrationByType: vi.fn(async () => null),
  getPlan: vi.fn(async () => null),
  getTeam: vi.fn(async () => null),
  getPlanObjectives: vi.fn(async () => []),
  getObjectiveKeyResults: vi.fn(async () => []),
  getInitiativeCountsByPlan: vi.fn(async () => []),
  getInitiative: vi.fn(async () => null),
  getKeyResult: vi.fn(async () => null),
  getObjective: vi.fn(async () => null),
  getStrategyRoom: vi.fn(async () => null),
  getUser: vi.fn(async () => null),
  getKRCheckins: vi.fn(async () => []),
  getWorkspaceRecentCheckins: vi.fn(async () => []),
  listDriftFindings: vi.fn(async () => []),
}));

// Phase 2 invite-team-member tool transitively imports auth + email helpers
// from `server/lib/`. auth.ts boot-guards JWT_SECRET, so stub them to keep
// the module graph happy without setting real env vars in the test runner.
vi.mock("./lib/auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));
vi.mock("./lib/email", () => ({ sendEmail: vi.fn(async () => true) }));
vi.mock("./lib/email-templates", () => ({ renderInvitationEmail: vi.fn(() => "<p>stub</p>") }));

vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));
vi.mock("./lib/integrations/oauth-helpers", () => ({
  decryptCredentials: vi.fn(() => ({ access_token: "tok_stub" })),
}));
vi.mock("./lib/teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn(async () => "team_company"),
  TeamAccessError: class extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
    }
  },
}));

// Imports come AFTER vi.mock so the mocks take effect on the module graph.
import { runToolLoop } from "./lib/pace/tool-loop";
import { paceTools, paceToolSchemas } from "./lib/pace/tools";
import * as storage from "./storage";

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

/**
 * What this test actually protects (D4 from plan-eng-review 2026-05-15):
 *
 * Anthropic's responses are mocked, so we cannot verify "Pace will never
 * fabricate" with a unit test — that would require a live model call. What we
 * CAN verify:
 *
 *   1. Given the system prompt + tool list + user message + workspace state,
 *      the loop runs `get_current_focus` first (Rule 1).
 *   2. The resolved entity id is passed into `get_plan_details` (Rule 2).
 *
 * Those two facts together mean: when Pace asks Anthropic to generate the
 * final response, Anthropic has FRESH ground-truth in its context
 * (status: "draft", objectives: []) — not a stale snapshot. Whether Anthropic
 * then fabricates from priors is up to Anthropic; the system prompt's
 * CRITICAL RULE + the read-tool results are the prompt-level guardrails, NOT
 * this test.
 *
 * Live-model behavioral verification happens via the prod canary turn (see
 * spec §14 Rollout) — that's the only place fabrication itself can be
 * observed.
 */
describe("Fabrication regression: 2026-05-03 empty-draft-plan incident", () => {
  it("Pace calls get_current_focus then get_plan_details for an empty draft plan", async () => {
    // Workspace owns an empty draft plan. The 2026-05-03 incident: Pace saw
    // "Product Q2 Plans" in the ACTIVE PLANS workspace snapshot (names only)
    // and fabricated objectives + KRs around it. With Phase 4, Pace MUST read
    // the ground truth via get_current_focus → get_plan_details before
    // describing the plan.
    (storage.getPlan as any).mockResolvedValue({
      id: "p_draft",
      name: "Product Q2 Plans",
      description: null,
      status: "draft",
      timePeriodStart: "2026-04-01",
      timePeriodEnd: "2026-06-30",
      teamId: null,
      parentPlanId: null,
      workspaceId: "ws_it",
    });
    (storage.getPlanObjectives as any).mockResolvedValue([]);
    (storage.getInitiativeCountsByPlan as any).mockResolvedValue([]);
    (storage.getTeam as any).mockResolvedValue(null);

    const mockAnthropic = {
      messages: {
        create: vi.fn()
          // Turn 1: model asks "what is the user looking at?" → get_current_focus
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_1", name: "get_current_focus", input: {} }],
            "tool_use",
          ))
          // Turn 2: model reads the resolved planId and fetches ground truth
          .mockResolvedValueOnce(makeMsg(
            [{ type: "tool_use", id: "tu_2", name: "get_plan_details", input: { planId: "p_draft" } }],
            "tool_use",
          ))
          // Turn 3: model synthesizes a faithful response. Mocked text only —
          // the real fabrication-resistance verification happens via the prod
          // canary turn.
          .mockResolvedValueOnce(makeMsg(
            [{
              type: "text",
              text: 'This plan ("Product Q2 Plans") is currently in DRAFT status with 0 objectives and 0 KRs. Would you like help drafting them?',
            }],
            "end_turn",
          )),
      },
    };

    const result = await runToolLoop({
      client: mockAnthropic as any,
      model: "claude-sonnet-4-6",
      system: "test prompt",
      initialMessages: [{ role: "user", content: "tell me about this plan" }],
      tools: paceToolSchemas(),
      toolRegistry: paceTools,
      ctx: {
        workspaceId: "ws_it",
        userId: "u_it",
        userRole: "editor",
        conversationId: "c_it",
        auditActor: { userId: "u_it" },
        pageContext: { pathname: "/plans/p_draft" },
      },
    });

    // BEHAVIORAL RULE 1: get_current_focus was called FIRST, resolved to the
    // empty draft plan via the pageContext.pathname → ROUTE_PATTERNS table.
    expect(result.toolCallsExecuted[0].name).toBe("get_current_focus");
    expect(result.toolCallsExecuted[0].output).toMatchObject({
      status: "ok",
      data: { kind: "plan", id: "p_draft" },
    });

    // BEHAVIORAL RULE 2: get_plan_details was called with the resolved id,
    // returning the empty draft shape (status: "draft", objectives: []) that
    // the system prompt's CRITICAL RULE warns Pace against fabricating around.
    expect(result.toolCallsExecuted[1].name).toBe("get_plan_details");
    expect(result.toolCallsExecuted[1].output).toMatchObject({
      status: "ok",
      data: { status: "draft", objectives: [] },
    });

    // No Rule 3 (D4): we cannot assert on Pace's final text under mocked
    // Anthropic. The fabrication-prevention contract is Rules 1+2 (correct
    // ground-truth in context) + the system prompt's CRITICAL RULE. Live
    // verification = prod canary.
  });
});
