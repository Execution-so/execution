import { db } from "../../db";
import { initiatives, integrationSyncLogs } from "@shared/schema";
import { eq, and, isNotNull } from "drizzle-orm";
import { getFreshCredentials } from "./fresh-credentials";
import { SYNC_ISSUE_CAP } from "./jira-sync";
import { createAuditLog, getIntegrationByType } from "../../storage";
import { getInitiativeInWorkspace, updateInitiativeInWorkspace } from "../../storage-scoped";
import type { IssueItem } from "../onboarding/signal-reads";

interface LinearIssueState {
  name: string;
  type: "backlog" | "unstarted" | "started" | "completed" | "canceled";
}

interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  state: LinearIssueState;
}

type InitiativeStatus = "not_started" | "in_progress" | "blocked" | "completed" | "cancelled";

async function getLinearCredentials(workspaceId: string): Promise<{
  accessToken: string;
  integrationId: string;
} | null> {
  const integration = await getIntegrationByType(workspaceId, "linear");
  // A Composio row shares this integrationType; its credentials are not a native token.
  if (!integration || integration.status !== "active" || integration.substrate !== "native") return null;

  // Decrypt + single-flight refresh + persist live in one place (H14/M12).
  const credentials = await getFreshCredentials(integration);
  if (!credentials) return null;

  return { accessToken: credentials.access_token, integrationId: integration.id };
}

export async function fetchLinearProjects(workspaceId: string): Promise<{
  id: string;
  name: string;
  state: string;
  issueCount: number;
}[]> {
  const creds = await getLinearCredentials(workspaceId);
  if (!creds) return [];

  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: `{
        projects(first: 50) {
          nodes {
            id
            name
            state
            issues { nodes { id } }
          }
        }
      }`,
    }),
  });

  const data = await res.json();
  const projects = data?.data?.projects?.nodes || [];

  return projects.map((p: any) => ({
    id: p.id,
    name: p.name,
    state: p.state,
    issueCount: p.issues?.nodes?.length || 0,
  }));
}

const LINEAR_ISSUE_PAGE_MAX = 250;

/** One-call issue+project counts for the onboarding reading sampler. issuesCapped=true
 *  when the issue page hit the 250 cap (true total may be higher → "250+" line). */
export async function countLinearIssues(
  workspaceId: string
): Promise<{ issues: number; projects: number; issuesCapped: boolean }> {
  const creds = await getLinearCredentials(workspaceId);
  if (!creds) return { issues: 0, projects: 0, issuesCapped: false };
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: `{ issues(first: ${LINEAR_ISSUE_PAGE_MAX}) { nodes { id } } projects(first: 250) { nodes { id } } }`,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Linear count failed: ${res.status}`);
  const data = await res.json();
  const issueNodes = data?.data?.issues?.nodes ?? [];
  const projectNodes = data?.data?.projects?.nodes ?? [];
  return {
    issues: issueNodes.length,
    projects: projectNodes.length,
    issuesCapped: issueNodes.length >= LINEAR_ISSUE_PAGE_MAX,
  };
}

async function fetchProjectIssues(
  accessToken: string,
  projectId: string
): Promise<LinearIssue[]> {
  const issues: LinearIssue[] = [];
  let after: string | null = null;

  // M11: follow pageInfo.endCursor until hasNextPage is false or the cap.
  // Progress is computed over every page, not the first 250.
  while (true) {
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query($projectId: String!, $after: String) {
          project(id: $projectId) {
            issues(first: ${LINEAR_ISSUE_PAGE_MAX}, after: $after) {
              nodes {
                id
                identifier
                title
                state { name type }
              }
              pageInfo { hasNextPage endCursor }
            }
          }
        }`,
        variables: { projectId, after },
      }),
    });

    // C8: never report a failed call as "0 issues" - the caller would write 0%
    // over the initiative's real progress. Throw on transport errors, GraphQL
    // errors, and a missing/inaccessible project; syncLinearInitiative's catch
    // returns success:false and leaves the initiative untouched.
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      throw new Error(`Linear issues fetch failed: HTTP ${res.status} ${body}`);
    }
    const data: any = await res.json();
    if (Array.isArray(data?.errors) && data.errors.length > 0) {
      throw new Error(`Linear GraphQL error: ${data.errors.map((e: any) => e?.message).join("; ")}`);
    }
    if (!data?.data?.project) {
      throw new Error(`Linear project ${projectId} not found or not accessible`);
    }
    const page: LinearIssue[] = data.data.project.issues?.nodes || [];
    issues.push(...page);
    const pageInfo = data.data.project.issues?.pageInfo;

    if (!pageInfo?.hasNextPage || !pageInfo.endCursor || page.length === 0) break;
    if (issues.length >= SYNC_ISSUE_CAP) {
      // ponytail: progress above the cap is over the first SYNC_ISSUE_CAP issues; raise the cap if a real project hits this
      console.warn(`[Linear Sync] ${projectId}: hit the ${SYNC_ISSUE_CAP}-issue cap`);
      break;
    }
    after = pageInfo.endCursor;
  }

  return issues;
}

export function calculateInitiativeProgress(issues: LinearIssue[]): {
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

  const completed = issues.filter((i) => i.state.type === "completed").length;
  const canceled = issues.filter((i) => i.state.type === "canceled").length;
  const started = issues.filter((i) => i.state.type === "started").length;

  const progressPercentage = Math.round((completed / issues.length) * 100);

  let status: InitiativeStatus;
  if (completed === issues.length) {
    status = "completed";
  } else if (canceled === issues.length) {
    status = "cancelled";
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

export async function syncLinearInitiative(
  workspaceId: string,
  initiativeId: string,
  externalIntegrationId: string,
  accessToken: string
): Promise<{ success: boolean; progressPercentage?: number; status?: InitiativeStatus; issueStats?: any; error?: string }> {
  try {
    const issues = await fetchProjectIssues(accessToken, externalIntegrationId);
    const result = calculateInitiativeProgress(issues);
    const before = await getInitiativeInWorkspace(initiativeId, workspaceId);

    await updateInitiativeInWorkspace(initiativeId, workspaceId, {
      progressPercentage: String(result.progressPercentage),
      status: result.status,
      externalLastSyncedAt: new Date(),
    });

    // backlog.md 888: the dashboard's shipped-this-week count and the
    // /dashboard/shipped-this-week endpoint both read audit_logs, not
    // initiatives.status. The PATCH /initiatives/:id route writes this row
    // on a manual edit; without it here a Linear-driven status change
    // silently drops out of the count. Only fire on a real transition, this
    // sync runs hourly for every linked initiative.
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
        console.warn(`[Linear Sync] Failed to write audit log for initiative ${initiativeId}:`, auditErr);
      }
    }

    return {
      success: true,
      progressPercentage: result.progressPercentage,
      status: result.status,
      issueStats: result.issueStats,
    };
  } catch (error: any) {
    console.error(`[Linear Sync] Failed to sync initiative ${initiativeId}:`, error);
    return { success: false, error: error.message };
  }
}

// ---------------------------------------------------------------------------
// Signal-engine helpers (cold-start reads)
// ---------------------------------------------------------------------------

export function mapLinearIssues(gql: unknown): IssueItem[] {
  const nodes = (gql as any)?.issues?.nodes ?? [];
  return nodes.map((n: any) => ({
    id: String(n.id ?? ""),
    assignee: n.assignee?.name ?? n.assignee?.displayName ?? null,
    state: n.state?.type ?? "unknown",
    closedOrMerged: ["completed", "canceled"].includes(n.state?.type) || !!n.completedAt,
    updatedAt: String(n.updatedAt ?? ""),
    projectId: n.project?.id ?? null,
    projectName: n.project?.name ?? null,
  }));
}

export async function listLinearIssues(
  workspaceId: string,
  opts?: { cap?: number },
): Promise<{ items: IssueItem[]; capped: boolean }> {
  const cap = opts?.cap ?? 100;
  const creds = await getLinearCredentials(workspaceId);
  if (!creds) return { items: [], capped: false };
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: `query($n:Int!){ issues(first:$n){ nodes { id assignee { name displayName } state { type } updatedAt project { id name } completedAt } } }`,
      variables: { n: cap },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Linear list failed: ${res.status}`);
  const data = await res.json();
  const items = mapLinearIssues(data?.data ?? {});
  return { items, capped: items.length >= cap };
}

export async function syncAllLinearInitiatives(workspaceId: string): Promise<{
  synced: number;
  failed: number;
  errors: string[];
}> {
  const creds = await getLinearCredentials(workspaceId);
  if (!creds) return { synced: 0, failed: 0, errors: ["Linear not connected or token invalid"] };

  const linkedInitiatives = await db
    .select()
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        eq(initiatives.externalIntegrationType, "linear"),
        isNotNull(initiatives.externalIntegrationId)
      )
    );

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const init of linkedInitiatives) {
    const result = await syncLinearInitiative(
      workspaceId,
      init.id,
      init.externalIntegrationId!,
      creds.accessToken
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
    console.warn("[Linear Sync] Failed to write sync log:", logErr);
  }

  return { synced, failed, errors };
}
