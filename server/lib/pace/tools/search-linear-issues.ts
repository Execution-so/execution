import type { PaceTool } from "./types";
import { searchLinearIssues, type SearchLinearIssuesInput, type SearchLinearIssuesOutput } from "../handlers/search-linear-issues-handler";

export const searchLinearIssuesTool: PaceTool<SearchLinearIssuesInput, SearchLinearIssuesOutput> = {
  name: "search_linear_issues",
  description:
    "Search the workspace's connected Linear instance. Call this for fresh issue states beyond the " +
    "Available Linear teams list in the system prompt. Filter supports teamId, state " +
    "('started'/'completed'/'canceled'/etc.), assigneeId, updatedSince, and projectName (part of a Linear project's " +
    "name, case ignored; each issue also says its project). For multiple exact issues, pass their IDs alone " +
    "in query, separated by spaces. Unmatched IDs had no visible match under the filters. Otherwise query uses plain words matched against " +
    "issue titles and text, not filter syntax; put state, team and assignee in filter. Returns up to 50 issues.",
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
          projectName: { type: "string", maxLength: 200 },
        },
      },
      query: { type: "string", maxLength: 500 },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
  },
  handler: searchLinearIssues,
};
