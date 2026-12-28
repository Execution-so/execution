import type Anthropic from "@anthropic-ai/sdk";
import type { AnyPaceTool, ToolContext } from "./types";
import { loadSkillTool } from "./load-skill";
import { planWorkflowTool } from "./plan-workflow";
import { updateStepTool } from "./update-step";
import { checkPlanOverlapTool } from "./check-plan-overlap";
import { createOkrTool } from "./create-okr";
import { createInitiativeTool } from "./create-initiative";
import { createTaskTool } from "./create-task";
import { listTasksTool } from "./list-tasks";
import { updateOkrStatusTool } from "./update-okr-status";
import { captureDecisionTool } from "./capture-decision";
import { inviteTeamMemberTool } from "./invite-team-member";
import { getCurrentFocusTool } from "./get-current-focus";
import { getPlanDetailsTool } from "./get-plan-details";
import { getKrDetailsTool } from "./get-kr-details";
import { getRecentCheckinsTool } from "./get-recent-checkins";
import { getDriftFindingsTool } from "./get-drift-findings";
import { searchJiraIssuesTool } from "./search-jira-issues";
import { searchLinearIssuesTool } from "./search-linear-issues";
import { searchGithubPrsTool } from "./search-github-prs";
import { searchGithubCommitsTool } from "./search-github-commits";
import { getInitiativeGithubActivityTool } from "./get-initiative-github-activity";
import { getGithubVelocitySummaryTool } from "./get-github-velocity-summary";
import { noteIntegrationKnowledgeTool } from "./note-integration-knowledge";
import { recallIntegrationKnowledgeTool } from "./recall-integration-knowledge";
import { paceAgent, paceDecisions, paceDocuments, paceMemory, paceSlack, paceWatches } from "../../../edition-pace";
import type { TierFeature } from "../../billing/tier-config";

export const paceTools: AnyPaceTool[] = [
  // R1 meta-tool (first so it's always visible in the AVAILABLE TOOLS list)
  loadSkillTool as AnyPaceTool,
  // Bucket 2 meta-tools (declared first so they're salient in the AVAILABLE TOOLS list)
  planWorkflowTool as AnyPaceTool,
  updateStepTool as AnyPaceTool,
  checkPlanOverlapTool as AnyPaceTool,
  createOkrTool as AnyPaceTool,
  createInitiativeTool as AnyPaceTool,
  createTaskTool as AnyPaceTool,
  updateOkrStatusTool as AnyPaceTool,
  captureDecisionTool as AnyPaceTool,
  inviteTeamMemberTool as AnyPaceTool,
  // auto_checkin and the Jira, Linear, ClickUp and Slack proposal tools, when
  // the edition has agent actions.
  ...(paceAgent?.tools ?? []),
  // create_watch_rule, when the edition has watches.
  ...(paceWatches?.tools ?? []),
  // Phase 4 read tools
  getCurrentFocusTool as AnyPaceTool,
  getPlanDetailsTool as AnyPaceTool,
  getKrDetailsTool as AnyPaceTool,
  getRecentCheckinsTool as AnyPaceTool,
  getDriftFindingsTool as AnyPaceTool,
  listTasksTool as AnyPaceTool,
  searchJiraIssuesTool as AnyPaceTool,
  searchLinearIssuesTool as AnyPaceTool,
  // search_slack_channels, when the edition connects Slack.
  ...(paceSlack?.tools ?? []),
  // R2 Documents read tool (2026-05-23)
  ...(paceDocuments?.tools ?? []),
  ...(paceDecisions?.tools ?? []),
  // W22 GitHub read tools (2026-05-24) — all parallelSafe
  searchGithubPrsTool as AnyPaceTool,
  searchGithubCommitsTool as AnyPaceTool,
  getInitiativeGithubActivityTool as AnyPaceTool,
  getGithubVelocitySummaryTool as AnyPaceTool,
  // Phase 1 Integration Intelligence (2026-05-28)
  noteIntegrationKnowledgeTool as AnyPaceTool,
  recallIntegrationKnowledgeTool as AnyPaceTool,
  // note_memory and recall_memory, when the edition has memory.
  ...(paceMemory?.tools ?? []),
];

/**
 * Names of the tools a workspace's tier does not include. The route that runs
 * a chat turn drops them from the registry, so Pace is neither offered one nor
 * able to call it. The paid groups come whole from the seam: a tool added to
 * one inherits its feature.
 */
export function lockedToolNames(features: Record<TierFeature, boolean>): Set<string> {
  const names = (group: { tools: AnyPaceTool[] } | null) => group?.tools.map((t) => t.name) ?? [];
  const owned: [TierFeature, string[]][] = [
    ["paceMemory", names(paceMemory)],
    ["agentActions", names(paceAgent)],
    ["watchRules", names(paceWatches)],
    ["slackBot", names(paceSlack)],
    ["documents", names(paceDocuments)],
    // Free tools that are a side door into a paid surface: Drift Radar's
    // findings, and the decision log that only Strategy Rooms can show.
    ["driftRadarBasic", [getDriftFindingsTool.name]],
    ["strategyRooms", [captureDecisionTool.name, ...names(paceDecisions)]],
  ];
  return new Set(owned.flatMap(([feature, tools]) => (features[feature] ? [] : tools)));
}

export function paceToolSchemas(tools: AnyPaceTool[] = paceTools): Anthropic.Tool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));
}

export function toolByName(name: string): AnyPaceTool | undefined {
  return paceTools.find((t) => t.name === name);
}

export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<unknown> {
  const tool = paceTools.find((t) => t.name === name);
  if (!tool) throw new Error(`Tool not found: ${name}`);
  return tool.handler(input, ctx);
}
