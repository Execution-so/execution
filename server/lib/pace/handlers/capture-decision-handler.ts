import { createStrategicDecision } from "../../../storage";
import type { ToolContext } from "../tools/types";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";

export type DecisionStatus = "proposed" | "accepted" | "rejected" | "deferred";
export type DecisionImpact = "high" | "medium" | "low";

export interface PerformCaptureDecisionInput {
  title: string;
  description?: string;
  rationale?: string;
  status?: DecisionStatus;
  impact?: DecisionImpact;
}

export interface PerformCaptureDecisionOutput {
  decisionId: string;
  summary: string;
}

/**
 * Captures a strategic decision discussed in the Pace chat.
 *
 * Migrated from the CAPTURE_DECISION branch in pulse.ts (~lines 1409-1428
 * pre-migration). Behavior parity: same defaults (status='accepted',
 * impact='medium'), same context payload (capturedFrom = "strategy_room" if
 * inside a room else "pace_chat", conversationId from ctx).
 *
 * createStrategicDecision already logs a strategy_event row internally, so
 * no separate logStrategyEvent call here (would double-log).
 */
export async function performCaptureDecision(
  input: PerformCaptureDecisionInput,
  ctx: ToolContext,
): Promise<PerformCaptureDecisionOutput> {
  // POST /decisions asks for requireEditor; the chat routes take any member.
  if (!hasWorkspaceRole(ctx.userRole, "editor")) throw new Error(VIEW_ONLY_REFUSAL);
  const title = input.title.trim();
  if (!title || title.length > 500) throw new Error("Use a decision title between 1 and 500 characters.");
  const status = input.status ?? "accepted";
  const decision = await createStrategicDecision({
    workspaceId: ctx.workspaceId,
    roomId: ctx.roomId ?? null,
    planId: null,
    title,
    description: input.description ?? null,
    rationale: input.rationale ?? null,
    status,
    // This tool captures a decision just made in chat, never a historical import.
    decidedAt: status === "proposed" ? null : new Date(),
    impact: input.impact ?? "medium",
    decidedByUserId: ctx.userId,
    context: {
      capturedFrom: ctx.roomId ? "strategy_room" : "pace_chat",
      conversationId: ctx.conversationId,
    },
  });

  return {
    decisionId: decision.id,
    summary: `Decision logged: "${title}".`,
  };
}
