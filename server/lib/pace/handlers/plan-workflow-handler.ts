import { z } from "zod";
import { randomUUID } from "crypto";
import type { ToolContext } from "../tools/types";

export const PACE_WORKFLOW_MAX_STEPS = 6;

const stepSchema = z.object({
  id: z.string().regex(/^step-[1-9][0-9]?$/, "stepId must match step-N format"),
  label: z
    .string()
    .min(5, "label length too short (minimum 5 chars)")
    .max(100, "label length too long (maximum 100 chars)"),
  tool_hint: z.string().optional(),
});

export const planWorkflowInputSchema = z
  .object({
    goal: z.string().min(10).max(200),
    steps: z.array(stepSchema).min(2).max(PACE_WORKFLOW_MAX_STEPS),
  })
  .refine(
    (data) => new Set(data.steps.map((s) => s.id)).size === data.steps.length,
    { message: "stepIds must be unique", path: ["steps"] },
  );

export type PlanWorkflowInput = z.infer<typeof planWorkflowInputSchema>;

export interface PlanWorkflowOutput {
  workflowId: string;
  stepCount: number;
  acknowledged: boolean;
  reason?: string;
}

export async function handlePlanWorkflow(
  rawInput: unknown,
  ctx: ToolContext,
): Promise<PlanWorkflowOutput> {
  const input = planWorkflowInputSchema.parse(rawInput);

  // codex X7: meta-tools require streaming context
  if (!ctx.events) {
    return {
      workflowId: "",
      stepCount: 0,
      acknowledged: false,
      reason: "workflow streaming not enabled in this conversation",
    };
  }

  const workflowId = `wf-${randomUUID()}`;
  const accepted = ctx.events.onWorkflowPlanned({
    workflowId,
    goal: input.goal,
    steps: input.steps,
  });

  if (!accepted) {
    // eng A4: bus already has an active workflow this turn
    return {
      workflowId: "",
      stepCount: 0,
      acknowledged: false,
      reason: "workflow already active this turn",
    };
  }

  return {
    workflowId,
    stepCount: input.steps.length,
    acknowledged: true,
  };
}
