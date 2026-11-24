import { db } from "../../db";
import { initiatives, integrationSyncLogs } from "@shared/schema";
import { eq, and, isNotNull } from "drizzle-orm";
import { getFreshCredentials } from "./fresh-credentials";
import { createAuditLog, getIntegrationByType } from "../../storage";
import { getInitiativeInWorkspace, updateInitiativeInWorkspace } from "../../storage-scoped";
import type { IssueItem } from "../onboarding/signal-reads";

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    status: {
      name: string;
      statusCategory: {
        id: number;
        key: string;
        name: string;
      };
    };
  };
}

interface JiraProject {
  id: string;
  key: string;
  name: string;
  issueCount: number;
}

type InitiativeStatus = "not_started" | "in_progress" | "blocked" | "completed" | "cancelled";

async function getJiraCredentials(workspaceId: string): Promise<{
  accessToken: string;
  cloudId: string;
  integrationId: string;
} | null> {
  const integration = await getIntegrationByType(workspaceId, "jira");
  // A Composio row shares this integrationType; its credentials are not a native token.
  if (!integration || integration.status !== "active" || integration.substrate !== "native") return null;

  // Extract cloudId from integration configuration
  const config = integration.configuration as Record<string, any> | null;
  const cloudId = config?.cloudId;
  if (!cloudId) {
    console.error("[Jira Sync] No cloudId found in integration configuration");
    return null;
  }

  // Decrypt + single-flight refresh + persist live in one place (H14/M12).
  const credentials = await getFreshCredentials(integration);
  if (!credentials) return null;

  return { accessToken: credentials.access_token, cloudId, integrationId: integration.id };
}

function jiraApiBase(cloudId: string): string {
  return `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3`;
}

export async function fetchJiraProjects(workspaceId: string): Promise<JiraProject[]> {
  const creds = await getJiraCredentials(workspaceId);
  if (!creds) return [];

  const res = await fetch(`${jiraApiBase(creds.cloudId)}/project/search?maxResults=50`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    console.error("[Jira Sync] Failed to fetch projects:", res.status, await res.text());
    return [];
  }

  const data = await res.json();
  const projects = data?.values || [];

  return projects.map((p: any) => ({
    id: p.id,
    key: p.key,
    name: p.name,
    issueCount: 0, // Jira project search does not return issue count
  }));
}

// search/jql and search/approximate-count reject an empty or ORDER BY-only JQL (Atlassian CHANGE-2046).
// Bounded stand-in for "every issue the token can see": no issue predates this created date.
const ALL_ISSUES_JQL = 'created >= "1970-01-01"';

/** Approximate issue total (search/approximate-count) + project count for the onboarding reading sampler. */
export async function countJiraIssues(
  workspaceId: string
): Promise<{ issues: number; projects: number }> {
  const creds = await getJiraCredentials(workspaceId);
  if (!creds) return { issues: 0, projects: 0 };
  const projects = await fetchJiraProjects(workspaceId); // reuses creds path internally
  const res = await fetch(`${jiraApiBase(creds.cloudId)}/search/approximate-count`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jql: ALL_ISSUES_JQL }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Jira count failed: ${res.status}`);
  const data = await res.json();
  // A 200 without a count is a changed contract, not an empty site. Throw so the sampler shows "Connected", not "0 issues".
  if (typeof data?.count !== "number") throw new Error("Jira count failed: no count in the response");
  return { issues: data.count, projects: projects.length };
}

/** Hard ceiling on issues read per initiative sync (M11). Shared with linear-sync. */
export const SYNC_ISSUE_CAP = 2000;
// search/jql may return fewer per page than asked; the loop follows the token, not a count.
const JIRA_PAGE_SIZE = 100;

async function fetchJiraProjectIssues(
  accessToken: string,
  cloudId: string,
  projectKey: string
): Promise<JiraIssue[]> {
  const jql = encodeURIComponent(`project="${projectKey}"`);
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;

  // M11: follow nextPageToken until Jira stops sending one, an empty page comes
  // back, or the cap. Progress is computed over every page, not the first one.
  while (true) {
    // fields is explicit: search/jql returns bare ids unless asked.
    const url =
      `${jiraApiBase(cloudId)}/search/jql?jql=${jql}&maxResults=${JIRA_PAGE_SIZE}&fields=status,summary` +
      (nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : "");

    const res = await fetch(url, { method: "GET", headers });

    if (!res.ok) {
      // C8: never report a failed call as "0 issues" - the caller would write
      // 0% over the initiative's real progress. Throw; syncJiraInitiative's
      // catch returns success:false and leaves the initiative untouched.
      const body = (await res.text()).slice(0, 200);
      throw new Error(`Jira issues fetch failed: HTTP ${res.status} ${body}`);
    }

    const data = await res.json();
    // C8: a 200 without an issues array is a changed contract, not an empty project.
    if (!Array.isArray(data?.issues)) throw new Error("Jira issues fetch failed: no issues array in the response");
    const page: JiraIssue[] = data.issues;
    issues.push(...page);
    nextPageToken = data.nextPageToken;

    if (page.length === 0 || !nextPageToken) break;
    if (issues.length >= SYNC_ISSUE_CAP) {
      // ponytail: progress above the cap is over the first SYNC_ISSUE_CAP issues; raise the cap if a real project hits this
      console.warn(`[Jira Sync] ${projectKey}: hit the ${SYNC_ISSUE_CAP}-issue cap`);
      break;
    }
  }

  // C8 again: /search validated the JQL and answered 400 for a project the token
  // could not see. search/jql runs with validation off (CHANGE-2046), so a deleted,
  // archived or hidden project can come back as 200 with zero issues. Ask for the
  // project before believing an empty result; a real empty project still syncs to 0.
  if (issues.length === 0) {
    const res = await fetch(`${jiraApiBase(cloudId)}/project/${encodeURIComponent(projectKey)}`, { method: "GET", headers });
    const project = res.ok ? await res.json() : null;
    if (!project || project.archived || project.deleted) {
      throw new Error(`Jira project ${projectKey} is missing, archived or not visible to this connection (HTTP ${res.status})`);
    }
  }

  return issues;
}

export function calculateJiraProgress(issues: JiraIssue[]): {
  progressPercentage: number;
  status: InitiativeStatus;
  issueStats: { total: number; completed: number; started: number; canceled: number };
} {
  if (issues.length === 0) {
    return {
      progressPercentage: 0,
      status: "not_started",
      issueStats: { total: 0, completed: 0, started: 0, canceled: 0 },
    };
  }

  // Jira status categories: "new" = not started, "indeterminate" = in progress, "done" = completed
  const completed = issues.filter((i) => i.fields.status.statusCategory.key === "done").length;
  const started = issues.filter((i) => i.fields.status.statusCategory.key === "indeterminate").length;
  // Jira doesn't have a native "canceled" category, so canceled stays 0
  const canceled = 0;

  const progressPercentage = Math.round((completed / issues.length) * 100);

  let status: InitiativeStatus;
  if (completed === issues.length) {
    status = "completed";
  } else if (started > 0 || completed > 0) {
    status = "in_progress";
  } else {
    status = "not_started";
  }

  return {
    progressPercentage,
    status,
    issueStats: { total: issues.length, completed, started, canceled },
  };
}

export async function syncJiraInitiative(
  workspaceId: string,
  initiativeId: string,
  projectKey: string,
  accessToken: string,
  cloudId: string
): Promise<{ success: boolean; progressPercentage?: number; status?: InitiativeStatus; issueStats?: any; error?: string }> {
  try {
    const issues = await fetchJiraProjectIssues(accessToken, cloudId, projectKey);
    const result = calculateJiraProgress(issues);
    const before = await getInitiativeInWorkspace(initiativeId, workspaceId);

    await updateInitiativeInWorkspace(initiativeId, workspaceId, {
      progressPercentage: String(result.progressPercentage),
      status: result.status,
      externalLastSyncedAt: new Date(),
    });

    // backlog.md 888: the dashboard's shipped-this-week count and the
    // /dashboard/shipped-this-week endpoint both read audit_logs, not
    // initiatives.status. The PATCH /initiatives/:id route writes this row
    // on a manual edit; without it here a Jira-driven status change silently
    // drops out of the count. Only fire on a real transition, this sync runs
    // hourly for every linked initiative.
    if (before && before.status !== result.status) {
      try {
        await createAuditLog({
          workspaceId,
          action: "initiative_updated",
          entityType: "initiative",
          entityId: initiativeId,
          metadata: { status: result.status },
        });
      } catch (auditErr) {
        console.warn(`[Jira Sync] Failed to write audit log for initiative ${initiativeId}:`, auditErr);
      }
    }

    return {
      success: true,
      progressPercentage: result.progressPercentage,
      status: result.status,
      issueStats: result.issueStats,
    };
  } catch (error: any) {
    console.error(`[Jira Sync] Failed to sync initiative ${initiativeId}:`, error);
    return { success: false, error: error.message };
  }
}

// ---------------------------------------------------------------------------
// Signal-engine helpers (cold-start reads)
// ---------------------------------------------------------------------------

export function mapJiraIssues(payload: unknown): IssueItem[] {
  const issues = (payload as any)?.issues ?? [];
  return issues.map((i: any) => {
    const catKey = i.fields?.status?.statusCategory?.key ?? "unknown";
    return {
      id: String(i.id ?? i.key ?? ""),
      assignee: i.fields?.assignee?.displayName ?? i.fields?.assignee?.accountId ?? null,
      state: String(catKey),
      closedOrMerged: catKey === "done" || i.fields?.resolution != null,
      updatedAt: String(i.fields?.updated ?? ""),
      projectId: i.fields?.project?.id ?? null,
      projectName: i.fields?.project?.name ?? null,
    };
  });
}

export async function listJiraIssues(
  workspaceId: string,
  opts?: { cap?: number },
): Promise<{ items: IssueItem[]; capped: boolean }> {
  const cap = opts?.cap ?? 100;
  const creds = await getJiraCredentials(workspaceId);
  if (!creds) return { items: [], capped: false };
  const jql = encodeURIComponent(`${ALL_ISSUES_JQL} ORDER BY updated DESC`);
  const url = `${jiraApiBase(creds.cloudId)}/search/jql?jql=${jql}&maxResults=${cap}&fields=status,assignee,updated,project,resolution`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Jira list failed: ${res.status}`);
  const data = await res.json();
  const items = mapJiraIssues(data);
  return { items, capped: items.length >= cap };
}

export async function syncAllJiraInitiatives(workspaceId: string): Promise<{
  synced: number;
  failed: number;
  errors: string[];
}> {
  const creds = await getJiraCredentials(workspaceId);
  if (!creds) return { synced: 0, failed: 0, errors: ["Jira not connected or token invalid"] };

  const linkedInitiatives = await db
    .select()
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        eq(initiatives.externalIntegrationType, "jira"),
        isNotNull(initiatives.externalIntegrationId)
      )
    );

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const init of linkedInitiatives) {
    const result = await syncJiraInitiative(
      workspaceId,
      init.id,
      init.externalIntegrationId!,
      creds.accessToken,
      creds.cloudId
    );
    if (result.success) {
      synced++;
    } else {
      failed++;
      errors.push(`${init.title}: ${result.error}`);
    }
  }

  try {
    await db.insert(integrationSyncLogs).values({
      integrationId: creds.integrationId,
      syncStartedAt: new Date(),
      syncCompletedAt: new Date(),
      status: failed === 0 ? "success" : synced > 0 ? "partial" : "failed",
      entitiesSynced: synced,
      errors: errors.length > 0 ? errors : null,
    });
  } catch (logErr) {
    console.warn("[Jira Sync] Failed to write sync log:", logErr);
  }

  return { synced, failed, errors };
}
