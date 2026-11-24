import type { PaceTool } from "./types";
import {
  performCaptureDecision,
  type PerformCaptureDecisionInput,
  type PerformCaptureDecisionOutput,
} from "../handlers/capture-decision-handler";

export const captureDecisionTool: PaceTool<
  PerformCaptureDecisionInput,
  PerformCaptureDecisionOutput
> = {
  name: "capture_decision",
  description:
    "Log a strategic decision that just got made in the conversation. Use ONLY when the user explicitly agrees on " +
    "a direction, trade-off, or change — NOT for casual suggestions or things still under exploration. " +
    "If the chat is inside a Strategy Room, the decision automatically links to that room.",
  parallelSafe: false, // writes a decision + emits a strategy event
  inputSchema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Short, declarative decision statement, e.g. 'Drop Asia expansion in Q3'.",
      },
      description: {
        type: "string",
        description: "Optional. What was decided in 1-2 sentences.",
      },
      rationale: {
        type: "string",
        description: "Optional. Why this decision was made — the reasoning or trade-off.",
      },
      status: {
        type: "string",
        enum: ["proposed", "accepted", "rejected", "deferred"],
        description: "Defaults to 'accepted' (only call this tool when the user has agreed).",
      },
      impact: {
        type: "string",
        enum: ["high", "medium", "low"],
        description: "How impactful this decision is. Defaults to 'medium'.",
      },
    },
    required: ["title"],
  },
  handler: performCaptureDecision,
};
