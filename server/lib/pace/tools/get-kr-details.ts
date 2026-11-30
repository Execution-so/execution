import type { PaceTool } from "./types";
import {
  getKrDetails,
  type GetKrDetailsInput,
  type GetKrDetailsOutput,
} from "../handlers/get-kr-details-handler";

export const getKrDetailsTool: PaceTool<GetKrDetailsInput, GetKrDetailsOutput> = {
  name: "get_kr_details",
  description:
    "Read full KR detail including current/baseline/target values, status reasoning, last 5 check-ins, " +
    "linked initiatives, KR relationships. Call this when the user asks about a specific KR's progress, " +
    "values, or recent activity. The INTERNAL KR ID MAP lists titles + statuses + IDs only — for any " +
    "value, trend, or detail question, call this tool. Returns fresh values; do not infer numbers from " +
    "cached snapshot data. A null baseline or currentValue means no baseline yet (the first check-in sets " +
    "it): say so, never call it 0.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      keyResultId: {
        type: "string",
        minLength: 1,
        maxLength: 64,
        description: "UUID of the key result to fetch (from INTERNAL KR ID MAP).",
      },
      title: {
        type: "string",
        minLength: 1,
        maxLength: 200,
        description:
          "Instead of keyResultId: the user's words for a Key Result that is not in the INTERNAL KR ID MAP. " +
          "Matches titles holding every word. Use it before saying a Key Result does not exist.",
      },
    },
    required: [],
  },
  handler: getKrDetails,
};
