import { z } from "zod";
import type { ToolContext } from "../tools/types";

const updateStepInputSchema = z
  .object({
    stepId: z.string().regex(/^step-[1-9][0-9]?$/),
    status: z.enum(["in_progress", "completed", "failed", "skipped"]),
    reason: z.string().min(5).max(200).optional(),
  })
  .refine(
    (data) => {
      if (data.status === "failed" || data.status === "skipped") {
        return data.reason !== undefined && data.reason.length >= 5;
      }
      return true;
    },
    { message: "reason is required when status is failed or skipped", path: ["reason"] },
  );

export type UpdateStepInput = z.infer<typeof updateStepInputSchema>;

export interface UpdateStepOutput {
  acknowledged: boolean;
  reason?: string;
}

export async function handleUpdateStep(
  rawInput: unknown,
  ctx: ToolContext,
): Promise<UpdateStepOutput> {
  const input = updateStepInputSchema.parse(rawInput);

  if (!ctx.events) {
    return { acknowledged: false, reason: "workflow streaming not enabled in this conversation" };
  }

  if (!ctx.events.hasActiveWorkflow()) {
    return { acknowledged: false, reason: "no active workflow this turn" };
  }

  if (!ctx.events.validateStepId(input.stepId)) {
    return { acknowledged: false, reason: "unknown stepId" };
  }

  ctx.events.onStepUpdated({
    stepId: input.stepId,
    status: input.status,
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
  });
  return { acknowledged: true };
}
