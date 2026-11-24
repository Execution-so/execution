/**
 * Iron-rule canary regression test (Task 13, Pace Bucket 2 v1).
 *
 * Pins the headline Bucket 2 behavior:
 *   "user says 'investigate this plan'" → FIRST tool call IS `plan_workflow`.
 *
 * What this test PROVES with mocked Anthropic:
 *   • The tool registry exposes plan_workflow with the schema the model needs.
 *   • The system prompt Pace is sent (`assembleSystemPrompt`, the real one)
 *     contains the WORKFLOW PLANNING + AVAILABLE TOOLS instructions that pin
 *     plan_workflow as the required first call for multi-step workflows.
 *   • runToolLoop wires the registry + bus correctly so a scripted
 *     plan_workflow tool_use actually fires the workflow_planned event.
 *
 * What this test does NOT prove:
 *   • That a REAL Anthropic model will choose plan_workflow as the first call
 *     given this prompt. The mocked client is hand-scripted to return that
 *     tool_use. Real-LLM behavior is verified by T18 manual canary against
 *     Acme 2026 Annual Strategy.
 *
 * If this test fails, the regression is most likely one of:
 *   (a) plan_workflow was renamed / removed from the paceTools registry.
 *   (b) The WORKFLOW PLANNING block was reworded or dropped in
 *       `server/lib/pace/system-prompt.ts`.
 *   (c) runToolLoop's tool dispatch was rewired and meta-tools no longer
 *       route through the WorkflowEventBus.
 */

import { describe, it, expect, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";

// The tool registry transitively imports `../lib/auth`, which boot-guards
// JWT_SECRET. Mock auth helpers + the boot env to avoid the throw.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt-canary";
  process.env.STREAM_TOKEN_SECRET ||= "test-secret-stream-canary";
  process.env.SESSION_SECRET ||= "test-secret-session-canary";
});

vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(async () => "tok_canary"),
  getInvitationExpiry: vi.fn(() => new Date(Date.now() + 86_400_000)),
}));

// The tool handlers pull in storage, db, email, integrations, etc. None of
// that runs here, but the module graph still loads. Stub the heavy
// DB-touching modules so import resolution doesn't crash.
vi.mock("../../email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../email-templates", () => ({ renderInvitationEmail: vi.fn() }));
vi.mock("../integrations/oauth-helpers", () => ({
  decryptCredentials: vi.fn(() => ({ access_token: "tok_stub" })),
}));
vi.mock("../strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));
vi.mock("../teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn(async () => "team_company"),
  canAssignToTeam: vi.fn(async () => true),
  TeamAccessError: class extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
    }
  },
  getUserTeamsDetail: vi.fn(async () => []),
}));

import { runToolLoop } from "../tool-loop";
import { paceTools, paceToolSchemas } from "../tools";
import { createWorkflowEventBus } from "../workflow-event-bus";
import { assembleSystemPrompt } from "../system-prompt";

/** The prompt a chat turn in a small workspace is sent, built by the real assembler. */
function canarySystemPrompt(): string {
  return assembleSystemPrompt({
    workspaceContext: {
      workspace: { name: "Canary Co" },
      userRole: "owner",
      okrSummary: "",
      workspaceTeams: [],
      userTeams: [],
      healthMetrics: {
        totalOKRs: 1, rottingOKRs: 0, atRiskKRs: 0, onTrackKRs: 1,
        totalInitiatives: 0, blockedInitiatives: 0, delayedInitiatives: 0, healthScore: 100,
      },
      krReferenceList: [],
      activePlansSummary: '[Company] "2026 Annual Strategy" (Jan 2026 - Dec 2026) | Status: active | 1 obj, 1 KRs',
      planReferenceList: ['"2026 Annual Strategy" | Status: active [PLAN_ID:plan-1]'],
      documentContext: { companyInsights: "", teamInsights: "", recentUploads: "" },
    },
    integrations: [],
    budgetCheck: { used: 0, budget: 50000, usagePercent: 0, tier: "pro", isTrialing: false },
    user: { fullName: "Canary", jobTitle: null },
    userRole: "owner",
    pageContext: null,
    roomContext: null,
  });
}

function makeMsg(
  content: Anthropic.ContentBlock[],
  stop: Anthropic.Message["stop_reason"],
): Anthropic.Message {
  return {
    id: "m_canary",
    type: "message",
    role: "assistant",
    content,
    model: "claude-haiku-4-5",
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

describe("Iron-rule canary: 'investigate this plan' triggers plan_workflow FIRST", () => {
  it("first tool call IS plan_workflow when user asks to investigate a plan", async () => {
    const capturedEvents: Array<{ event: string; data: any }> = [];
    const bus = createWorkflowEventBus((event, data) => {
      capturedEvents.push({ event, data });
    });

    // Build registry + schemas from the real exports — this is what proves
    // the registry surfaces plan_workflow at all.
    const tools = paceToolSchemas();
    const planWorkflowSchema = tools.find((t) => t.name === "plan_workflow");
    expect(planWorkflowSchema, "plan_workflow MUST be registered in paceToolSchemas()").toBeDefined();

    const mockClient = {
      messages: {
        create: vi
          .fn()
          // Turn 1: model picks plan_workflow as first tool use.
          .mockResolvedValueOnce(
            makeMsg(
              [
                {
                  type: "tool_use",
                  id: "tu_first",
                  name: "plan_workflow",
                  input: {
                    goal: "Investigate drift on the 2026 Annual Strategy plan",
                    steps: [
                      { id: "step-1", label: "Pull drift findings for this plan" },
                      { id: "step-2", label: "Inspect top finding KR" },
                    ],
                  },
                } as Anthropic.ToolUseBlock,
              ],
              "tool_use",
            ),
          )
          // Turn 2: model wraps up with text (test only cares about turn 1).
          .mockResolvedValueOnce(
            makeMsg([{ type: "text", text: "Plan acknowledged." }], "end_turn"),
          ),
      },
    };

    await runToolLoop({
      client: mockClient as any,
      model: "claude-haiku-4-5",
      system: canarySystemPrompt(),
      initialMessages: [
        {
          role: "user",
          content:
            "Investigate this plan — what's going wrong and what should we do about it?",
        },
      ],
      tools,
      toolRegistry: paceTools,
      ctx: {
        workspaceId: "ws-canary",
        userId: "u-canary",
        userRole: "owner",
        conversationId: "conv-canary",
        auditActor: { userId: "u-canary" },
        events: bus,
      },
    });

    // Assertion 1 — what the MODEL emitted first (mocked, pins our scripting).
    // mock.results[0] for mockResolvedValueOnce is { type: 'return', value: Promise }
    // so we await the resolved promise to inspect the message.
    const firstResult = (mockClient.messages.create as any).mock.results[0];
    const firstResponse = (await firstResult.value) as Anthropic.Message;
    const firstToolUse = firstResponse.content.find(
      (b) => b.type === "tool_use",
    ) as Anthropic.ToolUseBlock | undefined;
    expect(firstToolUse?.name).toBe("plan_workflow");

    // Assertion 2 — what the LOOP actually dispatched (proves the real
    // plan_workflow handler ran against the real WorkflowEventBus and emitted
    // the workflow_planned event — i.e. registry + handler wiring is intact).
    const planned = capturedEvents.find((c) => c.event === "workflow_planned");
    expect(planned, "workflow_planned event MUST fire on first turn").toBeDefined();
    expect(planned!.data).toMatchObject({
      goal: "Investigate drift on the 2026 Annual Strategy plan",
    });
    expect(planned!.data.steps).toHaveLength(2);
  });

  it("system prompt contains the WORKFLOW PLANNING block and plan_workflow tool entry (regression guard)", () => {
    const prompt = canarySystemPrompt();
    // Load-bearing substrings of the prompt Pace is really sent.
    expect(prompt).toContain("WORKFLOW PLANNING:");
    expect(prompt).toContain("call `plan_workflow` FIRST");
    expect(prompt).toContain("- plan_workflow:");
    expect(prompt).toContain("- update_step:");
  });
});
