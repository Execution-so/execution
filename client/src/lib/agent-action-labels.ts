/**
 * One human label per agent action type (F3 design review 3A), shared by the
 * activity log and the team dashboard rail. A nightly card (pace_call, or any
 * row whose payload says source nightly_cycle) reads "Pace noticed overnight"
 * with Pace's observation as its summary.
 */
import { agentActionTypeEnum } from "@shared/schema";
import { composioActionLabel, composioActionSummary } from "@/lib/composio-action-display";

type AgentActionType = (typeof agentActionTypeEnum.enumValues)[number];

export const NIGHTLY_ACTION_LABEL = "Pace noticed overnight";

/** Typed on the enum, so a new action type without a label fails `npm run check`. */
export const AGENT_ACTION_LABELS: Record<AgentActionType, string> = {
  jira_create_issues: "Jira Issues",
  linear_create_issues: "Linear Issues",
  clickup_create_tasks: "ClickUp Tasks",
  slack_send_message: "Slack Message",
  slack_send_dm: "Slack DM",
  auto_checkin: "Auto Check-in",
  composio_execute: "App action",
  pace_call: NIGHTLY_ACTION_LABEL,
};

// Payloads are untyped jsonb on the wire.
type Payload = any;

export function isNightlyAction(actionType: string, payload: Payload): boolean {
  return actionType === "pace_call" || payload?.source === "nightly_cycle";
}

export function agentActionLabel(actionType: string, payload: Payload): string {
  if (isNightlyAction(actionType, payload)) return NIGHTLY_ACTION_LABEL;
  if (actionType === "composio_execute") return composioActionLabel(payload ?? {});
  return AGENT_ACTION_LABELS[actionType as AgentActionType] ?? actionType;
}

export function agentActionSummary(actionType: string, payload: Payload): string {
  if (isNightlyAction(actionType, payload) && typeof payload?.observation === "string") return payload.observation;
  switch (actionType) {
    case "jira_create_issues":
      return `Create ${payload?.issues?.length || 0} issue(s) in ${payload?.projectKey || "project"}`;
    case "linear_create_issues":
      return `Create ${payload?.issues?.length || 0} issue(s)`;
    case "clickup_create_tasks":
      return `Create ${payload?.tasks?.length || 0} task(s)`;
    case "slack_send_message":
      return `Message to ${payload?.channel || "channel"}`;
    case "slack_send_dm":
      return `DM to user`;
    case "auto_checkin":
      return `Update KR value to ${payload?.currentValue}`;
    case "composio_execute":
      return composioActionSummary(payload ?? {});
    default:
      return agentActionLabel(actionType, payload);
  }
}
