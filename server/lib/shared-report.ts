/**
 * Shared reports: pull requests by Key Result, frozen when a share link is
 * made and read from that link with no sign in.
 * Spec: docs/superpowers/specs/2026-11-11-the-bridge.md
 *
 * The link's token is never stored, only its SHA-256, so neither this table
 * nor a copy of it opens a report. An expired, revoked or unknown token reads
 * the same: nothing.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { db } from "../db";
import { keyResults, sharedReports } from "@shared/schema";
import {
  SHARE_DAYS,
  SHARE_MAX_LIVE,
  type SharedReport,
  type SharedReportCreated,
  type SharedReportLink,
  type SharedReportPullRequest,
} from "@shared/shared-report";
import type { PullRequestItem } from "@shared/github-pull-requests";
import { getWorkspace } from "../storage";
import { PR_WINDOW_DAYS, listPullRequests, listSortableKeyResults } from "./integrations/github-app/pull-requests";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Pull requests one report holds. */
const REPORT_MAX = 500;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

// The author and the branch stay behind: the page is read by people outside the workspace.
const brief = (pr: PullRequestItem): SharedReportPullRequest => ({
  repo: pr.repo,
  number: pr.number,
  title: pr.title,
  state: pr.state,
});

/** The page as it stands now: what the Pull Requests page groups, without the people. */
export async function buildSharedReport(workspaceId: string, sharedBy: string, now: Date): Promise<SharedReport> {
  const [workspace, list] = await Promise.all([getWorkspace(workspaceId), listPullRequests(workspaceId, REPORT_MAX)]);
  const linked = Array.from(new Set(list.pullRequests.flatMap((pr) => (pr.keyResultId ? [pr.keyResultId] : []))));
  // Scoped to the workspace by its own query, so the ids below are this workspace's.
  const listed = await listSortableKeyResults(workspaceId, linked);
  const statuses = new Map(
    listed.length === 0
      ? []
      : (
          await db
            .select({ id: keyResults.id, status: keyResults.status })
            .from(keyResults)
            .where(inArray(keyResults.id, listed.map((kr) => kr.id)))
        ).map((kr) => [kr.id, kr.status] as const),
  );
  const known = new Set(listed.map((kr) => kr.id));

  return {
    workspaceName: workspace?.name ?? "",
    sharedBy,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SHARE_DAYS * DAY_MS).toISOString(),
    windowDays: PR_WINDOW_DAYS,
    total: list.total,
    keyResults: listed.map((kr) => ({
      title: kr.title,
      planName: kr.planName,
      status: statuses.get(kr.id) ?? "not_started",
      pullRequests: list.pullRequests.filter((pr) => pr.keyResultId === kr.id).map(brief),
    })),
    unlinked: list.pullRequests.filter((pr) => !pr.keyResultId || !known.has(pr.keyResultId)).map(brief),
  };
}

/**
 * Freeze the report and make its link. The token in the answer is the only
 * copy there will ever be. "limit": the workspace already holds its 20.
 */
export async function createSharedReport(
  workspaceId: string,
  user: { id: string; name: string },
  now = new Date(),
): Promise<SharedReportCreated | "limit"> {
  // Rows past their date go whenever a link is made, in any workspace: the
  // report inside one is nobody's to keep.
  await db.delete(sharedReports).where(lt(sharedReports.expiresAt, now));

  // ponytail: counted, then inserted. Two requests in the same instant can
  // leave a workspace with 21. A cap that must hold needs a lock on the workspace row.
  const [counted] = await db
    .select({ live: sql<number>`count(*)::int` })
    .from(sharedReports)
    .where(eq(sharedReports.workspaceId, workspaceId));
  if (Number(counted?.live ?? 0) >= SHARE_MAX_LIVE) return "limit";

  const report = await buildSharedReport(workspaceId, user.name, now);
  const token = randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(sharedReports)
    .values({
      workspaceId,
      createdByUserId: user.id,
      tokenHash: hashOf(token),
      report,
      // One clock names the moment: the row says what the report inside it says.
      createdAt: now,
      expiresAt: new Date(report.expiresAt),
    })
    .returning({ id: sharedReports.id });
  return { id: row.id, token, sharedBy: report.sharedBy, createdAt: report.createdAt, expiresAt: report.expiresAt };
}

/** The workspace's live links, newest first. No token and no report: who made each one, and when it ends. */
export async function listSharedReports(workspaceId: string, now = new Date()): Promise<SharedReportLink[]> {
  const rows = await db
    .select({
      id: sharedReports.id,
      sharedBy: sql<string>`${sharedReports.report}->>'sharedBy'`,
      createdAt: sharedReports.createdAt,
      expiresAt: sharedReports.expiresAt,
    })
    .from(sharedReports)
    .where(and(eq(sharedReports.workspaceId, workspaceId), gt(sharedReports.expiresAt, now)))
    .orderBy(desc(sharedReports.createdAt))
    .limit(SHARE_MAX_LIVE);
  return rows.map((row) => ({
    id: row.id,
    sharedBy: row.sharedBy ?? "",
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

/** Delete a link and the report with it. False when the workspace has no such link, whoever else might. */
export async function revokeSharedReport(workspaceId: string, id: string): Promise<boolean> {
  const gone = await db
    .delete(sharedReports)
    .where(and(eq(sharedReports.id, id), eq(sharedReports.workspaceId, workspaceId)))
    .returning({ id: sharedReports.id });
  return gone.length > 0;
}

/** The report a token opens, or null. Null says nothing about why. */
export async function readSharedReport(token: string, now = new Date()): Promise<SharedReport | null> {
  const [row] = await db
    .select({ report: sharedReports.report })
    .from(sharedReports)
    .where(and(eq(sharedReports.tokenHash, hashOf(token)), gt(sharedReports.expiresAt, now)))
    .limit(1);
  return row ? (row.report as SharedReport) : null;
}
