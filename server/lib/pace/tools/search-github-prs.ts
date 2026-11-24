import type { PaceTool } from "./types";
import {
  searchGithubPrs,
  type SearchGithubPrsInput,
  type SearchGithubPrsOutput,
} from "../handlers/search-github-prs-handler";

export const searchGithubPrsTool: PaceTool<SearchGithubPrsInput, SearchGithubPrsOutput> = {
  name: "search_github_prs",
  description:
    "Search GitHub PRs across repos linked to this workspace. Use for \"what's open on the payments " +
    'repo", "what shipped last week" (set state="merged" and mergedSince=ISO date), "are there stale ' +
    'PRs blocking the auth-refactor initiative". Returns up to 50 with a truncation hint. If a repo ' +
    "isn't linked to an initiative in this workspace, it's not searchable — link it first via " +
    "/initiatives/<id>.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      repo: {
        type: "string",
        description: '"org/repo". Omit to search all repos linked to initiatives in this workspace.',
      },
      state: {
        type: "string",
        enum: ["open", "closed", "merged", "all"],
        description: 'PR state filter. Default "open". Use "merged" with mergedSince for "what shipped".',
      },
      author: { type: "string", description: "GitHub username to filter by." },
      mergedSince: {
        type: "string",
        description: 'ISO date (e.g. "2026-05-01"). Filters to PRs merged on or after this date.',
      },
      query: { type: "string", description: "Free-text matched across PR title and body." },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
  },
  handler: searchGithubPrs,
};
