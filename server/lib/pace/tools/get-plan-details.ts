import type { PaceTool } from "./types";
import {
  getPlanDetails,
  type GetPlanDetailsInput,
  type GetPlanDetailsOutput,
} from "../handlers/get-plan-details-handler";

export const getPlanDetailsTool: PaceTool<GetPlanDetailsInput, GetPlanDetailsOutput> = {
  name: "get_plan_details",
  description:
    "Read full plan detail including objectives + KRs + initiatives count. Call this when the user asks " +
    "about a specific plan's contents, status reasoning, or to verify an empty/draft plan before fabricating " +
    "a description. Required when ACTIVE PLANS shows 0 objectives or 0 KRs for the plan in question — do NOT " +
    "invent objectives or KR breakdowns. Returns fresh values; do not rely on cached snapshot data.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      planId: {
        type: "string",
        minLength: 1,
        maxLength: 64,
        description: "UUID of the plan to fetch.",
      },
    },
    required: ["planId"],
  },
  handler: getPlanDetails,
};
