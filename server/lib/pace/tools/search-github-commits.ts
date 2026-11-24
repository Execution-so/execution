import type { PaceTool } from "./types";
import {
  searchGithubCommits,
  type SearchGithubCommitsInput,
  type SearchGithubCommitsOutput,
} from "../handlers/search-github-commits-handler";

export const searchGithubCommitsTool: PaceTool<SearchGithubCommitsInput, SearchGithubCommitsOutput> = {
  name: "search_github_commits",
  description:
    "Search GitHub commits on a specific repo + branch. Use for 'when was the last commit on api-v2', " +
    "'what changed on the release branch last week'. Prefer `authorLogin` over `authorName` for " +
    "attribution — commit author metadata can be spoofed. The repo must be linked to at least one " +
    "initiative in this workspace.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      repo: {
        type: "string",
        description: '"org/repo". Required — commits have no useful cross-repo search.',
      },
      branch: {
        type: "string",
        description: "Branch to query. Defaults to the repo's default branch.",
      },
      author: {
        type: "string",
        description: "GitHub username to filter commits by author.",
      },
      since: {
        type: "string",
        description:
          'ISO date (e.g. "2026-05-01"). Returns commits on or after this date. Defaults to 30 days ago.',
      },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    required: ["repo"],
  },
  handler: searchGithubCommits,
};
