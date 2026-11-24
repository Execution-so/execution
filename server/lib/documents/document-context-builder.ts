import { getWorkspaceDocumentInsights } from "./document-storage";
import { db } from "../../db";
import { teams } from "@shared/schema";
import { eq, and } from "drizzle-orm";

interface DocumentContext {
  companyInsights: string;
  teamInsights: string;
  recentUploads: string;
}

/**
 * Builds document intelligence context for Pace's system prompt.
 * Target budget: ~2000 tokens total.
 *
 * D14: `currentUserId` is required to scope private docs to the asking
 * user. Anonymous control-plane callers (e.g. Slack bot) pass `null`,
 * which restricts the context to workspace-visible docs only.
 */
export async function buildDocumentContext(
  workspaceId: string,
  currentUserId: string | null,
  userTeamIds: string[],
  _query?: string
): Promise<DocumentContext> {
  // Get the Company default team
  const defaultTeam = await db
    .select()
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), eq(teams.isDefault, true)))
    .limit(1);

  const companyTeamId = defaultTeam[0]?.id;

  // Fetch company-level document insights
  const companyDocs = companyTeamId
    ? await getWorkspaceDocumentInsights(workspaceId, currentUserId, { teamId: companyTeamId, limit: 5 })
    : [];

  // Also fetch docs with no team (company-wide)
  const noTeamDocs = await getWorkspaceDocumentInsights(workspaceId, currentUserId, { limit: 5 });
  const allCompanyDocs = [...companyDocs, ...noTeamDocs.filter(d => !companyDocs.some(c => c.id === d.id))].slice(0, 5);

  // Fetch user's team document insights
  const teamDocs: typeof companyDocs = [];
  for (const teamId of userTeamIds.slice(0, 3)) {
    if (teamId === companyTeamId) continue;
    const docs = await getWorkspaceDocumentInsights(workspaceId, currentUserId, { teamId, limit: 3 });
    teamDocs.push(...docs);
  }

  // Format company insights
  let companyInsights = "";
  if (allCompanyDocs.length > 0) {
    const lines = allCompanyDocs.map((d) => formatDocumentInsight(d));
    companyInsights = lines.join("\n");
  }

  // Format team insights
  let teamInsightsStr = "";
  if (teamDocs.length > 0) {
    const lines = teamDocs.slice(0, 5).map((d) => formatDocumentInsight(d));
    teamInsightsStr = lines.join("\n");
  }

  // Recent uploads summary
  const allDocs = [...allCompanyDocs, ...teamDocs];
  const recentUploads = allDocs.length > 0
    ? `${allDocs.length} processed document(s) available.`
    : "No documents uploaded yet.";

  return {
    companyInsights: companyInsights || "No company-level documents processed.",
    teamInsights: teamInsightsStr || "No team-level documents processed.",
    recentUploads,
  };
}

function formatDocumentInsight(doc: {
  documentId: string;
  documentTitle: string;
  documentType: string | null;
  freshness: string | null;
  summary: string | null;
  documentCreatedAt: Date;
}): string {
  const freshnessNote = doc.freshness === "point_in_time" && isOlderThan90Days(doc.documentCreatedAt)
    ? " (may need updating)"
    : "";
  const type = doc.documentType ? `[${doc.documentType}]` : "";

  // R2 follow-up (2026-05-23): prompt summary intentionally minimal — just enough
  // ambient awareness (title + id + type + 1-line summary) for Pace to know a doc
  // exists and decide whether to call get_document_insights. Themes / goals /
  // decisions / risks / keyQuotes / dependencies / metrics moved behind the tool
  // so the Bucket 2 ch.2 verifier sees tool-result evidence for any doc-content
  // claim. See PR #96 verifier-flagged-as-ungrounded incident.
  const header = `--- ${type} "${doc.documentTitle}" (id: ${doc.documentId})${freshnessNote} ---`;
  const summaryLine = doc.summary ? `Summary: ${truncateSummary(doc.summary)}` : "";
  return summaryLine ? `${header}\n${summaryLine}` : header;
}

function truncateSummary(text: string): string {
  // 220 chars ≈ one tweet-ish line; the full structured insight lives behind
  // get_document_insights. If the summary is already short, return as-is.
  if (text.length <= 220) return text;
  return text.slice(0, 217) + "...";
}

function isOlderThan90Days(date: Date): boolean {
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
  return Date.now() - date.getTime() > ninetyDaysMs;
}
