/**
 * GitHub App webhook event handlers.
 *
 * Each handler:
 *   1. Parses the webhook payload
 *   2. Logs a strategy event of the appropriate type
 *   3. Matches the event to active initiative mappings (deterministic match)
 *
 * No code is fetched or stored — only commit metadata, PR titles, and timestamps.
 *
 * Mapping resolution: a strategy event "belongs to" an initiative if there's an
 * active row in initiative_github_mappings whose (repoFullName, branchPattern)
 * pair matches the webhook payload. branchPattern null = match any branch.
 */

import { db } from "../../../db";
import {
  strategyEvents,
  initiativeGithubMappings,
  type StrategyEvent,
} from "@shared/schema";
import { and, eq, sql } from "drizzle-orm";
import { getGithubInstallationByInstallationId, upsertGithubInstallation, deleteGithubInstallation, createAuditLog } from "../../../storage";

interface PushEventPayload {
  repository: { full_name: string; id: number };
  ref: string; // refs/heads/<branch>
  commits: Array<{
    id: string;
    message: string;
    timestamp: string;
    author: { name: string; email?: string; username?: string };
  }>;
  installation?: { id: number };
}

interface PullRequestEventPayload {
  action: string; // 'opened' | 'closed' | 'merged' | etc.
  repository: { full_name: string };
  pull_request: {
    id: number;
    number: number;
    title: string;
    merged: boolean;
    head: { ref: string };
    base: { ref: string };
    user: { login: string };
    created_at: string;
    merged_at: string | null;
  };
  installation?: { id: number };
}

interface DeploymentStatusPayload {
  deployment_status: { state: string; environment: string; created_at: string };
  deployment: { sha: string; ref: string };
  repository: { full_name: string };
  installation?: { id: number };
}

interface ReleasePayload {
  action: string;
  release: { id: number; tag_name: string; name: string | null; created_at: string };
  repository: { full_name: string };
  installation?: { id: number };
}

interface InstallationPayload {
  action: "created" | "deleted" | "suspend" | "unsuspend";
  installation: {
    id: number;
    account: { login: string; type: string };
  };
  sender: { id: number; login: string };
}

// ============================================================================
// Mapping resolver
// ============================================================================

/**
 * Returns the initiative ids whose active mappings match a given (repo, branch).
 * branchPattern null = any branch. Otherwise we do a literal match OR a simple
 * prefix glob (`feature/*` matches `feature/foo`, `feature/bar/baz`).
 */
async function resolveInitiativesForRef(
  workspaceId: string,
  repoFullName: string,
  branchName: string | null
): Promise<string[]> {
  const candidates = await db
    .select()
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.workspaceId, workspaceId),
        eq(initiativeGithubMappings.status, "active"),
        eq(initiativeGithubMappings.repoFullName, repoFullName)
      )
    );

  return candidates
    .filter((m) => {
      if (!m.branchPattern) return true; // null = match any branch
      if (!branchName) return false;
      if (m.branchPattern.endsWith("/*")) {
        const prefix = m.branchPattern.slice(0, -2);
        return branchName === prefix || branchName.startsWith(prefix + "/");
      }
      return m.branchPattern === branchName;
    })
    .map((m) => m.initiativeId);
}

async function workspaceFromInstallation(installationId: number): Promise<string | null> {
  const inst = await getGithubInstallationByInstallationId(String(installationId));
  return inst?.workspaceId ?? null;
}

// ============================================================================
// Event handlers
// ============================================================================

export async function handlePush(payload: PushEventPayload): Promise<void> {
  if (!payload.installation) return;
  const workspaceId = await workspaceFromInstallation(payload.installation.id);
  if (!workspaceId) return;

  const branch = payload.ref?.startsWith("refs/heads/") ? payload.ref.slice(11) : null;
  const initiativeIds = await resolveInitiativesForRef(workspaceId, payload.repository.full_name, branch);

  for (const commit of payload.commits) {
    // If multiple initiatives match, log one event per initiative so the
    // attribution is denormalized and downstream queries stay simple.
    const targets = initiativeIds.length > 0 ? initiativeIds : [null];
    for (const initiativeId of targets) {
      await db.insert(strategyEvents).values({
        workspaceId,
        eventType: "commit_pushed",
        source: "integration",
        entityType: initiativeId ? "initiative" : "github_commit",
        entityId: initiativeId ?? commit.id,
        payload: {
          repo: payload.repository.full_name,
          branch,
          sha: commit.id,
          message: commit.message.slice(0, 500),
          author: commit.author.name || commit.author.username || "unknown",
          committedAt: commit.timestamp,
        },
      });
    }
  }
}

export async function handlePullRequest(payload: PullRequestEventPayload): Promise<void> {
  if (!payload.installation) return;
  // Only react to opened and merged closes — ignore the rest of the action zoo
  const isOpened = payload.action === "opened";
  const isMerged = payload.action === "closed" && payload.pull_request.merged;
  if (!isOpened && !isMerged) return;

  const workspaceId = await workspaceFromInstallation(payload.installation.id);
  if (!workspaceId) return;

  const branch = payload.pull_request.head.ref;
  const initiativeIds = await resolveInitiativesForRef(workspaceId, payload.repository.full_name, branch);
  const targets = initiativeIds.length > 0 ? initiativeIds : [null];

  const eventType = isMerged ? "pr_merged" : "pr_opened";
  for (const initiativeId of targets) {
    await db.insert(strategyEvents).values({
      workspaceId,
      eventType,
      source: "integration",
      entityType: initiativeId ? "initiative" : "github_pr",
      entityId: initiativeId ?? String(payload.pull_request.id),
      payload: {
        repo: payload.repository.full_name,
        prNumber: payload.pull_request.number,
        title: payload.pull_request.title.slice(0, 500),
        author: payload.pull_request.user.login,
        headBranch: branch,
        baseBranch: payload.pull_request.base.ref,
        createdAt: payload.pull_request.created_at,
        mergedAt: payload.pull_request.merged_at,
      },
    });
  }

  // Audit log: PR merge events feed the "PR merges" row of the workspace
  // activity heatmap (server/lib/dashboard/activity-heatmap.ts reads
  // entity_type='commit' AND action='merged'). One row per merged PR is enough
  // — initiative fan-out lives in strategy_events above. Fire-and-forget;
  // failure here must not break the webhook handler.
  if (isMerged) {
    try {
      await createAuditLog({
        workspaceId,
        action: "merged",
        entityType: "commit",
        entityId: String(payload.pull_request.id),
        metadata: {
          repo: payload.repository.full_name,
          prNumber: payload.pull_request.number,
          title: payload.pull_request.title.slice(0, 500),
          author: payload.pull_request.user.login,
          mergedAt: payload.pull_request.merged_at,
          initiativeIds,
        },
      });
    } catch (err) {
      console.error("[github-app] createAuditLog(merged) failed", err);
    }
  }
}

export async function handleDeploymentStatus(payload: DeploymentStatusPayload): Promise<void> {
  if (!payload.installation) return;
  if (payload.deployment_status.state !== "success") return;
  const workspaceId = await workspaceFromInstallation(payload.installation.id);
  if (!workspaceId) return;

  const branch = payload.deployment.ref;
  const initiativeIds = await resolveInitiativesForRef(workspaceId, payload.repository.full_name, branch);
  const targets = initiativeIds.length > 0 ? initiativeIds : [null];

  for (const initiativeId of targets) {
    await db.insert(strategyEvents).values({
      workspaceId,
      eventType: "deployment_completed",
      source: "integration",
      entityType: initiativeId ? "initiative" : "github_deployment",
      entityId: initiativeId ?? `${payload.repository.full_name}:${payload.deployment.sha}`,
      payload: {
        repo: payload.repository.full_name,
        environment: payload.deployment_status.environment,
        sha: payload.deployment.sha,
        ref: payload.deployment.ref,
        deployedAt: payload.deployment_status.created_at,
      },
    });
  }
}

export async function handleRelease(payload: ReleasePayload): Promise<void> {
  if (!payload.installation) return;
  if (payload.action !== "published") return;
  const workspaceId = await workspaceFromInstallation(payload.installation.id);
  if (!workspaceId) return;

  await db.insert(strategyEvents).values({
    workspaceId,
    eventType: "release_published",
    source: "integration",
    entityType: "github_release",
    entityId: String(payload.release.id),
    payload: {
      repo: payload.repository.full_name,
      tag: payload.release.tag_name,
      name: payload.release.name,
      releasedAt: payload.release.created_at,
    },
  });
}

/**
 * Installation lifecycle. The "created" action arrives BEFORE our setup
 * callback runs, so the workspaceId may not be set yet — we upsert with a
 * placeholder workspaceId and the callback in routes/github-app.ts updates it.
 *
 * For Phase 4 v0 we only react to "deleted" — the create flow happens via the
 * setup callback (which has the user's session and can resolve the workspace).
 */
export async function handleInstallation(payload: InstallationPayload): Promise<void> {
  if (payload.action === "deleted") {
    await deleteGithubInstallation(String(payload.installation.id));
  }
  // created/suspend/unsuspend handled out of band by the OAuth callback flow
}
