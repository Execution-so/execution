import type { CitationEntityType } from "@/components/pace/CitationChip";

export type PaceCitationSource =
  | "drift_findings"
  | "key_results"
  | "initiatives"
  | "kr_checkins"
  | "plans"
  | "objectives"
  | "audit_logs"
  | "jira_issue"
  | "linear_issue"
  | "clickup_task"
  | "slack_channel"
  | "documents";

export function mapCitationSourceToEntityType(
  source: PaceCitationSource,
): CitationEntityType {
  switch (source) {
    case "drift_findings":
      return "driftFinding";
    case "key_results":
      return "kr";
    case "initiatives":
      return "initiative";
    case "kr_checkins":
      return "checkin";
    case "plans":
      return "plan";
    case "objectives":
      return "objective";
    case "audit_logs":
      return "commit";
    case "jira_issue":
      return "jiraIssue";
    case "linear_issue":
      return "linearIssue";
    case "clickup_task":
      return "clickupTask";
    case "slack_channel":
      return "slackChannel";
    case "documents":
      return "document";
  }
}
