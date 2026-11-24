import type { PaceTool } from "./types";
import {
  getDriftFindings,
  type GetDriftFindingsInput,
  type GetDriftFindingsOutput,
} from "../handlers/get-drift-findings-handler";

export const getDriftFindingsTool: PaceTool<GetDriftFindingsInput, GetDriftFindingsOutput> = {
  name: "get_drift_findings",
  description:
    "Read drift radar findings filtered by severity / entity. Call this for any 'what's at risk' or " +
    "'why is X behind' question. Drift findings are the ground truth — do not infer risk reasoning from " +
    "KR statuses alone. Composite findings anchor on an initiative; customer-signal and source-conflict " +
    "findings anchor on a Key Result (keyResultId in the output, entityType 'key_result'). Default 20 (max 50). " +
    "entityType filtering supports 'initiative', 'objective', and 'key_result'. To narrow to a plan, " +
    "filter by the plan's objectives/initiatives.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      entityType: { type: "string", enum: ["initiative", "objective", "key_result"] },
      entityId: { type: "string", maxLength: 64 },
      severity: { type: "string", enum: ["high", "medium", "low"] },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
  },
  handler: getDriftFindings,
};
