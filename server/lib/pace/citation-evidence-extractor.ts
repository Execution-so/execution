import type { PaceCitationSource } from "@shared/schema";

export type CitationEvidenceEntry = { source: PaceCitationSource; external_url?: string };
export type CitationEvidence = Map<string, CitationEvidenceEntry>;

type ToolCallExecuted = {
  name: string;
  input: unknown;
  output: { status: string; data: unknown; truncation?: unknown };
};

const SOURCE_PRIORITY: PaceCitationSource[] = [
  "jira_issue", "linear_issue", "clickup_task", "slack_channel",
  "drift_findings", "initiatives", "key_results", "kr_checkins",
  "plans", "objectives", "audit_logs", "documents",
];

function priorityOf(source: PaceCitationSource): number {
  const idx = SOURCE_PRIORITY.indexOf(source);
  return idx === -1 ? 999 : idx;
}

function setIfHigherPriority(
  evidence: CitationEvidence,
  rowId: string,
  entry: CitationEvidenceEntry,
): void {
  if (!rowId) return;
  const existing = evidence.get(rowId);
  if (!existing || priorityOf(entry.source) < priorityOf(existing.source)) {
    evidence.set(rowId, entry);
  }
}

export function extractCitationEvidenceFromToolCalls(
  toolCallsExecuted: ToolCallExecuted[],
): CitationEvidence {
  const evidence: CitationEvidence = new Map();

  for (const call of toolCallsExecuted) {
    if (call.output?.status !== "ok") continue;
    const data = call.output.data as Record<string, unknown> | null;
    if (!data) continue;

    switch (call.name) {
      case "search_jira_issues": {
        const issues = (data.issues ?? []) as Array<{ key?: string; browseUrl?: string }>;
        for (const issue of issues) {
          if (typeof issue.key === "string") {
            setIfHigherPriority(evidence, issue.key, {
              source: "jira_issue",
              external_url: typeof issue.browseUrl === "string" ? issue.browseUrl : undefined,
            });
          }
        }
        break;
      }
      case "search_linear_issues": {
        const issues = (data.issues ?? []) as Array<{ id?: string; url?: string }>;
        for (const issue of issues) {
          if (typeof issue.id === "string") {
            setIfHigherPriority(evidence, issue.id, {
              source: "linear_issue",
              external_url: typeof issue.url === "string" ? issue.url : undefined,
            });
          }
        }
        break;
      }
      case "search_slack_channels": {
        const channels = (data.channels ?? []) as Array<{ id?: string; url?: string }>;
        for (const channel of channels) {
          if (typeof channel.id === "string") {
            setIfHigherPriority(evidence, channel.id, {
              source: "slack_channel",
              external_url: typeof channel.url === "string" ? channel.url : undefined,
            });
          }
        }
        break;
      }
      case "get_drift_findings": {
        // Handler returns {status, data: DriftFindingRow[]} — a bare array under
        // `data`, NOT `findings` (codex C10: the old accessor matched nothing, so
        // drift citations never extracted). keyResultId is the CS-finding anchor.
        const findings = (Array.isArray(data) ? data : []) as Array<{
          id?: string;
          keyResultId?: string | null;
        }>;
        for (const finding of findings) {
          if (typeof finding.id === "string") {
            setIfHigherPriority(evidence, finding.id, { source: "drift_findings" });
          }
          if (typeof finding.keyResultId === "string") {
            setIfHigherPriority(evidence, finding.keyResultId, { source: "key_results" });
          }
        }
        break;
      }
      case "get_recent_checkins": {
        const checkins = (data.checkins ?? []) as Array<{ id?: string }>;
        for (const ci of checkins) {
          if (typeof ci.id === "string") {
            setIfHigherPriority(evidence, ci.id, { source: "kr_checkins" });
          }
        }
        break;
      }
      case "get_kr_details": {
        if (typeof data.id === "string") {
          setIfHigherPriority(evidence, data.id, { source: "key_results" });
        }
        const checkins = (data.recentCheckins ?? []) as Array<{ id?: string }>;
        for (const ci of checkins) {
          if (typeof ci.id === "string") {
            setIfHigherPriority(evidence, ci.id, { source: "kr_checkins" });
          }
        }
        const initiatives = (data.linkedInitiatives ?? []) as Array<{ id?: string }>;
        for (const init of initiatives) {
          if (typeof init.id === "string") {
            setIfHigherPriority(evidence, init.id, { source: "initiatives" });
          }
        }
        break;
      }
      case "get_plan_details": {
        if (typeof data.id === "string") {
          setIfHigherPriority(evidence, data.id, { source: "plans" });
        }
        const objectives = (data.objectives ?? []) as Array<{
          id?: string;
          keyResults?: Array<{ id?: string }>;
        }>;
        for (const obj of objectives) {
          if (typeof obj.id === "string") {
            setIfHigherPriority(evidence, obj.id, { source: "objectives" });
          }
          for (const kr of obj.keyResults ?? []) {
            if (typeof kr.id === "string") {
              setIfHigherPriority(evidence, kr.id, { source: "key_results" });
            }
          }
        }
        break;
      }
      case "get_document_insights": {
        // R2 (2026-05-23): tag the document row id so Pace's <sources> footer
        // can cite document content. No external_url — documents are internal.
        if (typeof data.id === "string") {
          setIfHigherPriority(evidence, data.id, { source: "documents" });
        }
        break;
      }
      default:
        // Unknown tool name → silently skip.
        break;
    }
  }

  return evidence;
}
