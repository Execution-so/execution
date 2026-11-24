import type { PaceTool } from "./types";
import { paceAgent } from "../../../edition-pace";
import {
  performUpdateOkrStatus,
  type PerformUpdateOkrStatusInput,
  type PerformUpdateOkrStatusOutput,
} from "../handlers/update-okr-status-handler";

export const updateOkrStatusTool: PaceTool<
  PerformUpdateOkrStatusInput,
  PerformUpdateOkrStatusOutput
> = {
  name: "update_okr_status",
  description:
    "Update a Key Result's status (e.g. mark as 'on_track', 'at_risk', 'achieved'). Use ONLY for status-only changes" +
    (paceAgent
      ? " — for value/progress updates (e.g. 'set revenue to 50k', 'move progress to 75'), use the " +
        "auto_checkin tool instead so the user can approve the new value"
      : "") +
    ". Pull keyResultId from the INTERNAL KR ID MAP — never invent.",
  parallelSafe: false, // writes
  inputSchema: {
    type: "object",
    properties: {
      keyResultId: {
        type: "string",
        description: "UUID of the Key Result to update. Pull from the INTERNAL KR ID MAP.",
      },
      status: {
        type: "string",
        enum: ["not_started", "on_track", "at_risk", "behind", "achieved"],
        description: "New status to set.",
      },
      comment: {
        type: "string",
        description:
          "Optional context for the status change. Saved as a check-in annotation; does not change currentValue.",
      },
    },
    required: ["keyResultId", "status"],
  },
  handler: performUpdateOkrStatus,
};
