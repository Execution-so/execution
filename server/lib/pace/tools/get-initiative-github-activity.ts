import type { PaceTool } from "./types";
import {
  getInitiativeGithubActivity,
  type GetInitiativeGithubActivityInput,
  type GetInitiativeGithubActivityOutput,
} from "../handlers/get-initiative-github-activity-handler";

export const getInitiativeGithubActivityTool: PaceTool<
  GetInitiativeGithubActivityInput,
  GetInitiativeGithubActivityOutput
> = {
  name: "get_initiative_github_activity",
  description:
    "Read full GitHub activity for one initiative — linked repos, recent PRs + commits, and " +
    "velocity metrics (commits/PRs in window, merge times, open + stale PR counts). Call this for " +
    "any 'is this initiative moving / blocked / stuck' question on an initiative with GitHub " +
    "mappings. Returns linkedRepos=[] if the initiative exists but has no GitHub mapping — suggest " +
    "the user link a repo rather than fabricating activity. Unconfirmed (proposed) mappings are " +
    "listed with status 'proposed' and are NOT activity-fetched — flag them as candidates to " +
    "confirm, don't assert them as real.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      initiativeId: { type: "string", description: "The initiative's ID." },
      windowDays: {
        type: "integer",
        minimum: 1,
        maximum: 90,
        description: "Look-back window in days for velocity + recent activity. Default 14.",
      },
    },
    required: ["initiativeId"],
  },
  handler: getInitiativeGithubActivity,
};
