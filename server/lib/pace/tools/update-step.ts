import type Anthropic from "@anthropic-ai/sdk";
import type { PaceTool } from "./types";
import {
  handleUpdateStep,
  type UpdateStepInput,
  type UpdateStepOutput,
} from "../handlers/update-step-handler";

const inputSchema: Anthropic.Tool["input_schema"] = {
  type: "object",
  properties: {
    stepId: {
      type: "string",
      pattern: "^step-[1-9][0-9]?$",
      description: "Step ID from the active plan_workflow.",
    },
    status: {
      type: "string",
      enum: ["in_progress", "completed", "failed", "skipped"],
      description: "Step status transition. Call in_progress before tools, completed after.",
    },
    reason: {
      type: "string",
      minLength: 5,
      maxLength: 200,
      description: "Required when status is failed or skipped.",
    },
  },
  required: ["stepId", "status"],
};

export const updateStepTool: PaceTool<UpdateStepInput, UpdateStepOutput> = {
  name: "update_step",
  description:
    "Mark a step in the active workflow as in_progress, completed, failed, or skipped. " +
    "Call BEFORE the step's tools (in_progress) and AFTER (completed). For failed/skipped, " +
    "include a brief reason.",
  inputSchema,
  parallelSafe: false,
  handler: handleUpdateStep,
};
