import type Anthropic from "@anthropic-ai/sdk";
import type { PaceTool } from "./types";
import {
  handlePlanWorkflow,
  PACE_WORKFLOW_MAX_STEPS,
  type PlanWorkflowInput,
  type PlanWorkflowOutput,
} from "../handlers/plan-workflow-handler";

const inputSchema: Anthropic.Tool["input_schema"] = {
  type: "object",
  properties: {
    goal: {
      type: "string",
      minLength: 10,
      maxLength: 200,
      description: "One-sentence statement of what the workflow will accomplish.",
    },
    steps: {
      type: "array",
      minItems: 2,
      maxItems: PACE_WORKFLOW_MAX_STEPS,
      items: {
        type: "object",
        properties: {
          id: {
            type: "string",
            pattern: "^step-[1-9][0-9]?$",
            description: "Stable step ID. Re-use with update_step.",
          },
          label: {
            type: "string",
            minLength: 5,
            maxLength: 100,
            description: "User-visible step description.",
          },
          tool_hint: {
            type: "string",
            description: "Optional. Which Pace tool(s) this step plans to use.",
          },
        },
        required: ["id", "label"],
      },
    },
  },
  required: ["goal", "steps"],
};

export const planWorkflowTool: PaceTool<PlanWorkflowInput, PlanWorkflowOutput> = {
  name: "plan_workflow",
  description:
    "Declare a 2-6 step plan for a multi-step workflow. MUST be called FIRST when " +
    "investigating, fixing, diagnosing, auditing, or planning anything that needs " +
    "more than one tool call. Single-question reads don't need this.",
  inputSchema,
  parallelSafe: false,
  handler: handlePlanWorkflow,
};
