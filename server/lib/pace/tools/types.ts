import type Anthropic from "@anthropic-ai/sdk";

export interface AuditActor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

export interface ToolContext {
  workspaceId: string;
  userId: string;
  userRole: string;
  conversationId: string;
  auditActor: AuditActor;
  /**
   * Optional strategy room context. Set when the Pace chat is happening inside
   * a Strategy Room — propagates into captured decisions so the decision links
   * back to the room. Undefined for the general Pace chat surface.
   */
  roomId?: string;
  /**
   * Optional display name / email for the user. Used by handlers that send
   * outbound email on behalf of the user (e.g. invite_team_member's email body).
   * Falls back gracefully when omitted.
   */
  userFullName?: string;
  userEmail?: string;
  /**
   * Phase 4: navigation context. The frontend sends the raw URL pathname
   * (e.g. "/plans/abc-123") so get_current_focus can resolve it to an entity
   * ID server-side via route-patterns.ts. Other tools ignore this field.
   */
  pageContext?: {
    pathname?: string;
  };
  /**
   * R1: the workspace's resolved skill registry for this turn. Set by the route
   * (pulse.ts) when PACE_LOAD_SKILL_ENABLED. The load_skill handler validates
   * requested names against this snapshot (no per-call DB re-query). Undefined
   * in legacy all-in-context mode.
   */
  skillRegistry?: import("../skills/registry").PaceSkill[];
  /** Per-request event bus. Set by the SSE route; undefined elsewhere. */
  events?: WorkflowEventBus;
  /** AbortController.signal from the SSE route's req.on("close") hook (codex X11). */
  abortSignal?: AbortSignal;
}

export interface PaceTool<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  inputSchema: Anthropic.Tool["input_schema"];
  handler: (input: TInput, ctx: ToolContext) => Promise<TOutput>;
  /**
   * Tools that mutate shared state (DB writes, external API writes) MUST set
   * this to false. The loop will execute them sequentially even when the model
   * requests multiple tools in one turn. Default true (safe for read-only tools).
   */
  parallelSafe?: boolean;
  /** External tools route through approveAndExecuteAction — set in Phase 3. */
  requiresApproval?: boolean;
}

export type AnyPaceTool = PaceTool<unknown, unknown>;

/**
 * Shared "integration is not connected" sentinel used by all 5 external Phase 3
 * tools (jira/linear/clickup/slack_send_message/slack_send_dm). When a handler
 * returns this, the pulse.ts loop helper appends a ⚠ summary line and does NOT
 * push a proposedAction onto createdResults — so the user sees the explanation
 * instead of a doomed approve-button card.
 *
 * Defined once here so a future change (e.g. adding a reconnect deeplink field)
 * touches one file instead of 5 handlers.
 */
export type UnavailableSentinel = { status: "unavailable"; summary: string };

/**
 * Shared "proposed agent action" sentinel — same shape as auto_checkin's output
 * (Phase 2 reference). External tools (Phase 3) extend this with the
 * UnavailableSentinel union.
 */
export type ProposedSentinel = { status: "proposed"; agentActionId: string; summary: string };

/** Runtime guard for the ProposedSentinel shape. Co-located with the type so
 *  route code can detect a proposed-action tool output without importing the
 *  heavy tool-loop module. */
export function isProposedSentinel(out: unknown): out is ProposedSentinel {
  return (
    typeof out === "object" &&
    out !== null &&
    (out as any).status === "proposed" &&
    typeof (out as any).agentActionId === "string" &&
    typeof (out as any).summary === "string"
  );
}

/** Card-bridge tail (a): collect the agent-action ids of every ProposedSentinel
 *  among a turn's tool outputs. Used by the SSE stream route to link the
 *  just-persisted assistant message to the actions it proposed. */
export function collectProposedActionIds(
  toolCalls: ReadonlyArray<{ output: unknown }>,
): string[] {
  return toolCalls
    .map((tc) => tc.output)
    .filter(isProposedSentinel)
    .map((o) => o.agentActionId);
}

/**
 * R1 load_skill result. The loop detects `loaded` and merges toolNames into
 * activeTools for the NEXT iteration; `unavailable` lets the model self-correct.
 */
export type LoadSkillSentinel =
  | { status: "loaded"; skills: string[]; toolNames: string[]; summary: string }
  | { status: "unavailable"; requested: string[]; available: string[]; summary: string };

export type StepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped";

export interface WorkflowStep {
  id: string;
  label: string;
  tool_hint?: string;
}

export interface WorkflowPlannedEvent {
  workflowId: string;
  goal: string;
  steps: WorkflowStep[];
}

export interface StepUpdatedEvent {
  stepId: string;
  status: Exclude<StepStatus, "pending">;
  reason?: string;
}

export interface ToolEvent {
  name: string;
  toolUseId: string;
  durationMs?: number;
  ok?: boolean;
}

export interface ProposedActionEvent {
  agentActionId: string;
  summary: string;
  kind: string;
  // Bridge: full action so the client can render the approval card from the streaming path.
  // Optional — a (rare) null getAgentAction fallback emits the thin event without them.
  actionType?: string;
  actionPayload?: Record<string, unknown>;
  expiresAt?: string; // ISO string
  // False for an action linked to no initiative or Key Result: only an editor or above
  // may approve or reject it (#485), so the card hides the buttons from a viewer.
  linked?: boolean;
}

/**
 * Per-request stateful event bus. SSE route creates one per response; any other
 * caller of the tool loop leaves ctx.events undefined (no-op).
 *
 * Read-side (validateStepId, hasActiveWorkflow, shouldAbortForRetryStorm) is queried
 * by handlers. Emit-side (onWorkflowPlanned returns boolean for A4 hard-error;
 * other on* methods return void) is called by handlers AND by runToolLoop's
 * sentinel-detection branch.
 */
export interface WorkflowEventBus {
  hasActiveWorkflow(): boolean;
  validateStepId(stepId: string): boolean;
  /** Returns true when the model has retried plan_workflow >= 3 times this turn. */
  shouldAbortForRetryStorm(): boolean;
  /** Returns false if a workflow is already active (codex A4 hard-error). */
  onWorkflowPlanned(event: WorkflowPlannedEvent): boolean;
  onStepUpdated(event: StepUpdatedEvent): void;
  onToolStarted(event: ToolEvent): void;
  onToolCompleted(event: ToolEvent): void;
  onProposedAction(event: ProposedActionEvent): void;
}

/**
 * Shared read-tool envelope. All 8 Phase 4 read tools return this shape.
 * Status discriminator separates success (ok + data + optional truncation hint)
 * from the two failure modes Pace handles distinctly.
 *
 * - `not_found`: entity does not exist OR exists but is cross-workspace (zero-leakage rule)
 * - `unavailable`: external integration not connected / token expired / scope missing
 *
 * Note (D6 from plan-eng-review 2026-05-15):
 * - `total` is intentionally NOT in the truncation envelope. Handlers don't run
 *   a separate count(*) query to compute it, so any value other than `returned`
 *   would be wrong. The `hint` string is enough signal for Pace to narrow filters.
 * - `forbidden` is intentionally NOT in the status union. Phase 4 doesn't add
 *   new permission scoping (see spec §4); if a viewer can't see an entity, it
 *   surfaces as `not_found` (matches the zero-leakage rule for cross-workspace).
 *   Re-add `forbidden` in Phase 4b if a handler actually needs to distinguish.
 *
 * Field naming note: failure modes use `reason: string` (developer-facing
 * diagnostic) — distinct from Phase 3's `UnavailableSentinel.summary` and
 * `ProposedSentinel.summary` (user-facing copy rendered verbatim by pulse.ts).
 * Anthropic's loop synthesizes a natural-language response from the read-tool
 * `reason` on the next iteration; write-tool sentinels are rendered as-is.
 */
export type ReadToolResult<T> =
  | {
      status: "ok";
      data: T;
      truncation?: { returned: number; hint: string };
    }
  | { status: "not_found"; reason: string }
  | { status: "unavailable"; reason: string };
