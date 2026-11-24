import type { PaceTool } from "./types";
import { paceKrParents } from "../../../edition-pace";
import { performCreateOkr, type PerformCreateOkrInput, type PerformCreateOkrOutput } from "../handlers/create-okr-handler";

export const createOkrTool: PaceTool<PerformCreateOkrInput, PerformCreateOkrOutput> = {
  name: "create_okr",
  description:
    "Create a new Plan with one Objective, 2-4 Key Results, and optional Initiatives. Call ONLY after the user has " +
    "explicitly confirmed the draft ('yes', 'create it', 'save'). Before calling, if no target plan/team was specified, " +
    "call check_plan_overlap first to warn the user about existing plans in the same window.",
  parallelSafe: false, // writes
  inputSchema: {
    type: "object",
    properties: {
      objective: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
        },
        required: ["title"],
      },
      keyResults: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            target: { type: "number", description: "Target value (numeric)." },
            baseline: {
              type: "number",
              description: "Only a number the user wrote in this conversation. Leave it out otherwise.",
            },
            unit: {
              type: "string",
              enum: ["count", "%", "$", "users", "points", "days"],
              description: "Unit of measure.",
            },
            ...paceKrParents?.keyResultProperties,
          },
          required: ["title", "target", "unit"],
        },
      },
      initiatives: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            linkedKrTitle: { type: "string", description: "Which KR (by title from this same block) this initiative supports. First KR if omitted." },
            startDate: { type: "string", description: "ISO YYYY-MM-DD. Defaults to today." },
            endDate: { type: "string", description: "ISO YYYY-MM-DD. Defaults to 90 days from today." },
          },
          required: ["title"],
        },
      },
    },
    required: ["objective", "keyResults"],
  },
  handler: performCreateOkr,
};
