import type { PaceTool } from "./types";
import { searchJiraIssues, type SearchJiraIssuesInput, type SearchJiraIssuesOutput } from "../handlers/search-jira-issues-handler";

export const searchJiraIssuesTool: PaceTool<SearchJiraIssuesInput, SearchJiraIssuesOutput> = {
  name: "search_jira_issues",
  description:
    "Search the workspace's connected Jira instance via JQL. Call this for fresh ticket states beyond " +
    "the Available Jira projects list in the system prompt — e.g., 'what's blocked in PROD project', " +
    "'show me tickets updated this week'. Returns up to 50 issues with truncation hint; narrow JQL if " +
    "you hit the cap. Invalid JQL returns a syntax error — retry with corrected query.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      jql: { type: "string", minLength: 1, maxLength: 2000, description: "JQL query string." },
      fields: { type: "array", items: { type: "string" }, description: "Field names to return." },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    required: ["jql"],
  },
  handler: searchJiraIssues,
};
