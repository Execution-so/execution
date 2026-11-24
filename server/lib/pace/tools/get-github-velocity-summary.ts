import type { PaceTool } from "./types";
import {
  getGithubVelocitySummary,
  type GetGithubVelocitySummaryInput,
  type GetGithubVelocitySummaryOutput,
} from "../handlers/get-github-velocity-summary-handler";

export const getGithubVelocitySummaryTool: PaceTool<
  GetGithubVelocitySummaryInput,
  GetGithubVelocitySummaryOutput
> = {
  name: "get_github_velocity_summary",
  description:
    "Read GitHub velocity summary for one or more repos — commit count, PR cadence, merge times, " +
    "open + stale PR counts over a window. Use for 'which repos are slowing down', 'are we shipping " +
    "less this sprint', 'how\\'s the eng team doing'. Workspace-wide if `repos` omitted (the 15 " +
    "most-recently-active linked repos, with a truncation hint beyond that).",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      repos: {
        type: "array",
        items: { type: "string" },
        description:
          '"org/repo" list to scope the summary. Omit to get all workspace-linked repos (capped at 15 most-recently-active).',
      },
      windowDays: {
        type: "integer",
        minimum: 1,
        maximum: 90,
        description: "Look-back window in days for velocity metrics. Default 14.",
      },
    },
  },
  handler: getGithubVelocitySummary,
};
