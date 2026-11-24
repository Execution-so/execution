import type { PaceTool } from "./types";
import {
  getRecentCheckins,
  type GetRecentCheckinsInput,
  type GetRecentCheckinsOutput,
} from "../handlers/get-recent-checkins-handler";

export const getRecentCheckinsTool: PaceTool<GetRecentCheckinsInput, GetRecentCheckinsOutput> = {
  name: "get_recent_checkins",
  description:
    "Read recent check-in feed across the workspace or filtered by KR/owner. Call this for 'how's progress " +
    "been', 'what happened this week', or to verify check-in counts before claiming staleness. Default " +
    "window is 30 days; default limit 20 (max 100). Narrow filters to drill down.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      keyResultId: { type: "string", maxLength: 64, description: "Filter to a specific KR." },
      ownerId: { type: "string", maxLength: 64, description: "Filter to check-ins by a specific user." },
      since: { type: "string", maxLength: 32, description: "ISO date — only check-ins after this date." },
      limit: { type: "integer", minimum: 1, maximum: 100, description: "Max rows to return (default 20)." },
    },
  },
  handler: getRecentCheckins,
};
