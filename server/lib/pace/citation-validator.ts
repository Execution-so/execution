import type { ParsedCitation } from "./citation-parser";
import type { CitationEvidence } from "./citation-evidence-extractor";
import type { PaceCitationSource } from "@shared/schema";
import {
  getJiraBrowseUrl, getLinearIssueUrl, getClickUpTaskUrl, getSlackChannelUrl,
} from "../integrations/integration-helpers";

export type ValidatedCitation = {
  ref: number; row_id: string; source: PaceCitationSource; external_url: string | null;
};
export type DroppedCitation = { ref: number; row_id: string; reason: "not_in_evidence" };

const EXTERNAL_SOURCES = new Set<PaceCitationSource>([
  "jira_issue", "linear_issue", "clickup_task", "slack_channel",
]);

async function resolveExternalUrl(
  source: PaceCitationSource, rowId: string, workspaceId: string,
): Promise<string | null> {
  switch (source) {
    case "jira_issue": return getJiraBrowseUrl(workspaceId, rowId);
    case "linear_issue": return getLinearIssueUrl(workspaceId, rowId);
    case "clickup_task": return getClickUpTaskUrl(workspaceId, rowId);
    case "slack_channel": return getSlackChannelUrl(workspaceId, rowId);
    default: return null;
  }
}

export async function validateCitations(
  parsed: ParsedCitation[],
  evidence: CitationEvidence,
  workspaceId: string,
): Promise<{ validated: ValidatedCitation[]; dropped: DroppedCitation[] }> {
  const validated: ValidatedCitation[] = [];
  const dropped: DroppedCitation[] = [];

  for (const citation of parsed) {
    const entry = evidence.get(citation.row_id);
    if (!entry) {
      dropped.push({ ref: citation.ref, row_id: citation.row_id, reason: "not_in_evidence" });
      continue;
    }
    let externalUrl: string | null = null;
    if (EXTERNAL_SOURCES.has(entry.source)) {
      externalUrl = entry.external_url
        ?? await resolveExternalUrl(entry.source, citation.row_id, workspaceId);
    }
    validated.push({
      ref: citation.ref, row_id: citation.row_id, source: entry.source, external_url: externalUrl,
    });
  }
  return { validated, dropped };
}
