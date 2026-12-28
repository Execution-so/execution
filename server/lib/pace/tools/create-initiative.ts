import type { PaceTool } from "./types";
import {
  performCreateInitiative,
  type PerformCreateInitiativeInput,
  type PerformCreateInitiativeOutput,
} from "../handlers/create-initiative-handler";

export const createInitiativeTool: PaceTool<
  PerformCreateInitiativeInput,
  PerformCreateInitiativeOutput
> = {
  name: "create_initiative",
  description:
    "Create a new Initiative (project / chunk of work) linked to exactly one Key Result. Executes immediately " +
    "when called; do not ask the user to confirm first, and do not wait for a prior 'yes' turn - a request to " +
    "suggest, add, or create initiatives is itself the go-ahead. Every initiative MUST link to " +
    "one KR — pull the keyResultId from the INTERNAL KR ID MAP in the system context. If the user belongs to " +
    "multiple teams and no team was specified, the call will fail; ask the user which team this initiative " +
    "belongs under before retrying.",
  parallelSafe: false, // writes
  inputSchema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Action-oriented initiative title, e.g. 'Migrate billing to Stripe'.",
      },
      description: {
        type: "string",
        description: "Optional. Scope or context for the initiative — kept short, the user can expand later.",
      },
      keyResultId: {
        type: "string",
        description:
          "UUID of the Key Result this initiative serves. REQUIRED. Pull from the INTERNAL KR ID MAP in the system context — do not invent.",
      },
      teamId: {
        type: "string",
        description:
          "Optional team UUID. If omitted, defaults to the user's primary team. If the user is on multiple teams without a default, the call fails and the model must ask which team.",
      },
      status: {
        type: "string",
        enum: ["not_started", "in_progress", "blocked", "completed", "cancelled"],
        description: "Defaults to 'not_started' if omitted.",
      },
      startDate: {
        type: "string",
        description: "ISO YYYY-MM-DD. Defaults to today.",
      },
      endDate: {
        type: "string",
        description: "ISO YYYY-MM-DD. Defaults to 90 days after the start date.",
      },
    },
    required: ["title", "keyResultId"],
  },
  handler: performCreateInitiative,
};
