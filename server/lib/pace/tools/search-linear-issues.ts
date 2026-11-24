import type { PaceTool } from "./types";
import { searchLinearIssues, type SearchLinearIssuesInput, type SearchLinearIssuesOutput } from "../handlers/search-linear-issues-handler";

export const searchLinearIssuesTool: PaceTool<SearchLinearIssuesInput, SearchLinearIssuesOutput> = {
  name: "search_linear_issues",
  description:
    "Search the workspace's connected Linear instance. Call this for fresh issue states beyond the " +
    "Available Linear teams list in the system prompt. Filter supports teamId, state " +
    "('started'/'completed'/'canceled'/etc.), assigneeId, updatedSince. v1 filter set is limited — for " +
    "richer filtering use the free-text query field. Returns up to 50 issues.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      filter: {
        type: "object",
        properties: {
          teamId: { type: "string", maxLength: 64 },
          state: { type: "string", maxLength: 32 },
          assigneeId: { type: "string", maxLength: 64 },
          updatedSince: { type: "string", maxLength: 32 },
        },
      },
      query: { type: "string", maxLength: 500 },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
  },
  handler: searchLinearIssues,
};
