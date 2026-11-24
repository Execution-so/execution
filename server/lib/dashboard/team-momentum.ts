/**
 * Per-user momentum scoring for the TeammatesRail surface on the team dashboard.
 *
 * Spec: docs/superpowers/specs/2026-05-14-teammates-rail-momentum-design.md
 * Plan: docs/superpowers/plans/2026-05-14-teammates-rail-momentum.md
 *
 * The Revisions section at the top of the spec (D1-D13) OVERRIDES per-section
 * bodies wherever they conflict. Read it first.
 */

import { assertCanReadTeam, type WorkspaceRole } from "../teams/team-access";
import { and, eq, gte, lte, inArray, sql } from "drizzle-orm";
import { userTeamRoles, users, teams, krCheckins, keyResults, objectives, plans, auditLogs, initiatives, krRelationships } from "@shared/schema";
import { db } from "../../db";

/**
 * Per-event point weights. Same shape as the workspace velocity formula
 * (CLAUDE.md). Easy to retune - single constant table.
 */
export const SCORING_WEIGHTS = {
  CHECKIN_POSTED: 15,
  INITIATIVE_IN_PROGRESS: 10,
  INITIATIVE_COMPLETED: 25,
  PR_MERGED_ON_OWNED_INITIATIVE: 12,
  PLAN_CREATED: 5,
  KR_RELATIONSHIP_CREATED: 3,
} as const;

export const SCORE_CAP = 100;
export const ON_TRACK_THRESHOLD = 60;
export const DEFAULT_LIMIT = 8;
export const MAX_LIMIT = 24;

/** Single event credited to a user within the [now-14d, now] window. */
export interface RawPointEvent {
  userId: string;
  createdAt: Date;
  points: number;
}

/** Source identifier for the degraded envelope (D6-revised). */
export type PointSource =
  | "checkins"
  | "initiative_transitions"
  | "pr_merges"
  | "misc_audit";

export interface TeammateRow {
  id: string;
  name: string;
  role: string;
  /** ALWAYS a string per D9 item 3 (color hash fallback when no avatarUrl). */
  avatar: string;
  score: number;
  /** Pre-formatted: "+3" / "-2" / "0". */
  delta: string;
  status: "on-track" | "at-risk";
}

export interface ComputeTeamMomentumResult {
  mates: TeammateRow[];
  totalCount: number;
  degraded?: { sources: PointSource[] };
}

// 8-color palette aligned with tokens.fg-ish neutrals + accent palette.
// Deliberately muted so the avatar dot reads as identity-marker, not status.
const AVATAR_PALETTE = [
  "#8B5CF6", "#0EA5E9", "#10B981", "#F59E0B",
  "#EF4444", "#EC4899", "#6366F1", "#14B8A6",
];

/**
 * Deterministic per-name color for users without an avatar URL. Maps the first
 * character's lowercase code to one of 8 palette colors. Stable across requests
 * so the same teammate always shows the same dot.
 */
export function fallbackAvatarColor(name: string): string {
  const first = (name || "").trim().charAt(0).toLowerCase();
  if (!first) return AVATAR_PALETTE[0];
  const idx = first.charCodeAt(0) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[idx];
}

export interface RawMember {
  id: string;
  name: string;
  role: string;
  /** ALWAYS a string per D9 item 3 (color hash fallback when no avatarUrl). */
  avatar: string;
}

/**
 * Resolves the team's members joined to users, with the workspace-id binding
 * check (D9.7 defense-in-depth) and caller exclusion (D9.1).
 *
 * Returns:
 *  - `members`: rows with the caller filtered out, ready for scoring.
 *  - `totalCount`: total members on this team INCLUDING the caller. This is
 *    what the rail's "View all N" footer renders.
 */
export async function resolveTeamMembers(
  workspaceId: string,
  teamId: string,
  callerUserId: string,
): Promise<{ members: RawMember[]; totalCount: number }> {
  // Single 3-way join: userTeamRoles -> users -> teams (with workspace filter).
  const rows = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      role: userTeamRoles.role,
    })
    .from(userTeamRoles)
    .innerJoin(users, eq(userTeamRoles.userId, users.id))
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.teamId, teamId),
        eq(teams.workspaceId, workspaceId), // D9.7
      ),
    )
    .orderBy(users.fullName);

  const totalCount = rows.length;
  const members: RawMember[] = rows
    .filter((r: any) => r.id !== callerUserId) // D9.1 exclude self
    .map((r: any) => {
      const name = r.fullName || (r.email ?? "").split("@")[0] || "Unknown";
      return {
        id: r.id,
        name,
        role: (r.role || "").toUpperCase(),
        avatar: r.avatarUrl || fallbackAvatarColor(name), // D9.3
      };
    });

  return { members, totalCount };
}

/**
 * KR check-ins authored by team members, scoped to KRs whose plan belongs to
 * THIS team AND this workspace (D2 - 4-table JOIN push-down).
 *
 * D3 fallout: plans with teamId IS NULL never match `eq(plans.teamId, teamId)`,
 * so check-ins on null-team-plan KRs drop naturally at the SQL level.
 *
 * JOIN chain: kr_checkins -> key_results -> objectives -> plans
 * WHERE: plans.team_id = teamId AND plans.workspace_id = workspaceId
 *        AND kr_checkins.user_id IN memberIds
 *        AND kr_checkins.created_at BETWEEN since AND until
 */
export async function fetchCheckinPoints(
  workspaceId: string,
  teamId: string,
  memberIds: string[],
  since: Date,
  until: Date,
): Promise<RawPointEvent[]> {
  if (memberIds.length === 0) return [];

  const rows = await db
    .select({
      userId: krCheckins.userId,
      createdAt: krCheckins.createdAt,
    })
    .from(krCheckins)
    .innerJoin(keyResults, eq(krCheckins.keyResultId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        inArray(krCheckins.userId, memberIds),
        gte(krCheckins.createdAt, since),
        lte(krCheckins.createdAt, until),
        eq(plans.teamId, teamId), // D3: NULL teamId rows drop naturally
        eq(plans.workspaceId, workspaceId),
      ),
    );

  return rows.map((r: any) => ({
    userId: r.userId,
    createdAt: r.createdAt,
    points: SCORING_WEIGHTS.CHECKIN_POSTED,
  }));
}

const FORWARD_TRANSITIONS = ["in_progress", "completed"] as const;

/**
 * Initiative status forward-transitions. Credits the AUTHOR of the audit_log
 * row (audit_logs.user_id) for moving an initiative they own to a forward state.
 *
 * D9.5 dedup hack: audit_logs stores patched state only, not prior state.
 * Re-saving status='completed' emits another row. We post-filter by
 * (entityId, targetStatus) to keep one credit per transition per window.
 * Same pattern as computeShippedThisWeekCount (PR #19).
 */
export async function fetchInitiativeTransitionPoints(
  workspaceId: string,
  teamId: string,
  memberIds: string[],
  since: Date,
  until: Date,
): Promise<RawPointEvent[]> {
  if (memberIds.length === 0) return [];

  const rows = await db
    .select({
      userId: auditLogs.userId,
      createdAt: auditLogs.createdAt,
      entityId: auditLogs.entityId,
      targetStatus: sql<string>`${auditLogs.metadata}->>'status'`.as("targetStatus"),
    })
    .from(auditLogs)
    .innerJoin(initiatives, eq(auditLogs.entityId, initiatives.id))
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        eq(auditLogs.action, "initiative_updated"),
        eq(auditLogs.entityType, "initiative"),
        inArray(auditLogs.userId, memberIds),
        gte(auditLogs.createdAt, since),
        lte(auditLogs.createdAt, until),
        eq(initiatives.teamId, teamId),
        sql`${auditLogs.metadata}->>'status' IN ('in_progress', 'completed')`,
      ),
    );

  // Dedup hack - keep one row per (entityId, targetStatus) pair.
  // Prevents double-credit when a status is re-saved within the window.
  const seen = new Set<string>();
  const result: RawPointEvent[] = [];
  for (const r of rows as any[]) {
    const key = `${r.entityId}::${r.targetStatus}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const points = r.targetStatus === "completed"
      ? SCORING_WEIGHTS.INITIATIVE_COMPLETED
      : SCORING_WEIGHTS.INITIATIVE_IN_PROGRESS;
    result.push({ userId: r.userId, createdAt: r.createdAt, points });
  }
  return result;
}

/**
 * PR-merge attribution via `metadata.initiativeIds[*]` -> `initiatives.owner_id`
 * mapping. Each initiative owned by a team member (and on THIS team) credits
 * that owner 12 points per merge.
 *
 * D8 edge cases handled:
 *  - Missing initiativeIds (older github-app rows) -> no credit
 *  - Mixed owned+foreign initiativeIds in one row -> credit only the owned ones
 *  - Multi-initiative merge -> each owned initiative credits its owner
 */
export async function fetchPrMergePoints(
  workspaceId: string,
  teamId: string,
  memberIds: string[],
  since: Date,
  until: Date,
): Promise<RawPointEvent[]> {
  if (memberIds.length === 0) return [];

  // 1) Fetch merge audit rows in window with initiativeIds extracted.
  const auditRows = (await db
    .select({
      auditLogId: auditLogs.id,
      createdAt: auditLogs.createdAt,
      initiativeIds: sql<string[] | null>`${auditLogs.metadata}->'initiativeIds'`,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        eq(auditLogs.action, "merged"),
        eq(auditLogs.entityType, "commit"),
        gte(auditLogs.createdAt, since),
        lte(auditLogs.createdAt, until),
      ),
    )) as Array<{ auditLogId: string; createdAt: Date; initiativeIds: string[] | null }>;

  // Filter rows that have at least one initiativeId.
  const flat = auditRows.flatMap((row) =>
    !row.initiativeIds || !Array.isArray(row.initiativeIds)
      ? []
      : row.initiativeIds.map((iid) => ({ iid, createdAt: row.createdAt })),
  );

  if (flat.length === 0) return [];

  // 2) Lookup initiatives by id, filter to memberIds and team.
  const initiativeIdsAll = Array.from(new Set(flat.map((f) => f.iid)));
  const initRows = (await db
    .select({ id: initiatives.id, ownerId: initiatives.ownerId, teamId: initiatives.teamId })
    .from(initiatives)
    .where(
      and(
        inArray(initiatives.id, initiativeIdsAll),
        eq(initiatives.teamId, teamId),
        inArray(initiatives.ownerId, memberIds),
      ),
    )) as Array<{ id: string; ownerId: string; teamId: string }>;

  // Build ownerById only for rows that pass both filters (defense against mock
  // returning extra rows; in production the SQL WHERE handles this).
  const memberSet = new Set(memberIds);
  const ownerById = new Map(
    initRows
      .filter((r) => r.teamId === teamId && memberSet.has(r.ownerId))
      .map((r) => [r.id, r.ownerId]),
  );

  return flat
    .filter((f) => ownerById.has(f.iid))
    .map((f) => ({
      userId: ownerById.get(f.iid)!,
      createdAt: f.createdAt,
      points: SCORING_WEIGHTS.PR_MERGED_ON_OWNED_INITIATIVE,
    }));
}

/**
 * Lower-weight events: plan_created (5 points) + kr_relationship_created
 * (3 points). Each requires its own join to scope to the team.
 *
 * plan_created: audit_logs.entityId is the planId; filter by plans.teamId.
 * kr_relationship_created: chain through krRelationships -> keyResults ->
 * objectives -> plans to verify the KR belongs to this team.
 */
export async function fetchMiscAuditPoints(
  workspaceId: string,
  teamId: string,
  memberIds: string[],
  since: Date,
  until: Date,
): Promise<RawPointEvent[]> {
  if (memberIds.length === 0) return [];

  // plan_created: audit_logs.entityId is the planId; filter by plans.teamId
  const planRows = (await db
    .select({
      userId: auditLogs.userId,
      createdAt: auditLogs.createdAt,
      action: auditLogs.action,
    })
    .from(auditLogs)
    .innerJoin(plans, eq(auditLogs.entityId, plans.id))
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        eq(auditLogs.action, "plan_created"),
        inArray(auditLogs.userId, memberIds),
        gte(auditLogs.createdAt, since),
        lte(auditLogs.createdAt, until),
        eq(plans.teamId, teamId),
      ),
    )) as Array<{ userId: string; createdAt: Date; action: string }>;

  // kr_relationship_created: chain through krRelationships -> keyResults -> objectives -> plans
  const krRelRows = (await db
    .select({
      userId: auditLogs.userId,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .innerJoin(krRelationships, eq(auditLogs.entityId, krRelationships.id))
    .innerJoin(keyResults, eq(krRelationships.krId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        eq(auditLogs.action, "kr_relationship_created"),
        inArray(auditLogs.userId, memberIds),
        gte(auditLogs.createdAt, since),
        lte(auditLogs.createdAt, until),
        eq(plans.teamId, teamId),
      ),
    )) as Array<{ userId: string; createdAt: Date }>;

  return [
    ...planRows.map((r) => ({ userId: r.userId, createdAt: r.createdAt, points: SCORING_WEIGHTS.PLAN_CREATED })),
    ...krRelRows.map((r) => ({ userId: r.userId, createdAt: r.createdAt, points: SCORING_WEIGHTS.KR_RELATIONSHIP_CREATED })),
  ];
}

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Bucketize events by user, current vs prior 7d window. Returns scored rows. */
export function bucketizeAndScore(
  members: RawMember[],
  events: RawPointEvent[],
  now: Date,
): TeammateRow[] {
  const cutCurrent = new Date(now.getTime() - SEVEN_DAYS_MS);
  const cutPrior = new Date(now.getTime() - 2 * SEVEN_DAYS_MS);

  const currentByUser = new Map<string, number>();
  const priorByUser = new Map<string, number>();

  for (const e of events) {
    if (e.createdAt >= cutCurrent && e.createdAt <= now) {
      currentByUser.set(e.userId, (currentByUser.get(e.userId) ?? 0) + e.points);
    } else if (e.createdAt >= cutPrior && e.createdAt < cutCurrent) {
      priorByUser.set(e.userId, (priorByUser.get(e.userId) ?? 0) + e.points);
    }
  }

  return members.map((m) => {
    const score = Math.min(SCORE_CAP, currentByUser.get(m.id) ?? 0);
    const priorScore = Math.min(SCORE_CAP, priorByUser.get(m.id) ?? 0);
    const delta = score - priorScore;
    const deltaStr = delta > 0 ? `+${delta}` : String(delta);
    const status = score >= ON_TRACK_THRESHOLD ? "on-track" : "at-risk";
    return {
      id: m.id,
      name: m.name,
      role: m.role,
      avatar: m.avatar,
      score,
      delta: deltaStr,
      status,
    };
  });
}

/**
 * Dependency bag for computeTeamMomentum. Defaults to the real fetchers.
 * Pass a mock-filled object in tests to avoid same-module spy limitations.
 */
export interface ComputeMomentumDeps {
  resolveTeamMembers: typeof resolveTeamMembers;
  fetchCheckinPoints: typeof fetchCheckinPoints;
  fetchInitiativeTransitionPoints: typeof fetchInitiativeTransitionPoints;
  fetchPrMergePoints: typeof fetchPrMergePoints;
  fetchMiscAuditPoints: typeof fetchMiscAuditPoints;
}

const defaultDeps: ComputeMomentumDeps = {
  resolveTeamMembers,
  fetchCheckinPoints,
  fetchInitiativeTransitionPoints,
  fetchPrMergePoints,
  fetchMiscAuditPoints,
};

/**
 * Public entry point for the TeammatesRail momentum endpoint.
 *
 * 1. Access gate - throws TeamAccessError on failure (D5, D1).
 * 2. Resolve team members (excludes caller per D9.1).
 * 3. Early return when no scorable members.
 * 4. Promise.allSettled over 4 point-source fetchers (14-day window).
 * 5. Rejected sources add to degraded.sources; console.warn logged (D6-revised).
 * 6. bucketizeAndScore -> sort (score desc, name asc) -> slice to limit.
 * 7. Return { mates, totalCount, degraded? }.
 */
export async function computeTeamMomentum(
  workspaceId: string,
  teamId: string,
  userId: string,
  workspaceRole: WorkspaceRole,
  opts: { limit?: number } = {},
  _deps: ComputeMomentumDeps = defaultDeps,
): Promise<ComputeTeamMomentumResult> {
  // Step 1: Access gate - must run BEFORE any data fetch.
  await assertCanReadTeam(workspaceId, teamId, userId, workspaceRole);

  // Step 2: Resolve members (caller excluded, totalCount includes caller).
  const { members, totalCount } = await _deps.resolveTeamMembers(workspaceId, teamId, userId);

  // Step 3: Early return when there are no scorable peers.
  if (members.length === 0) {
    return { mates: [], totalCount };
  }

  const memberIds = members.map((m) => m.id);
  const now = new Date();
  const since = new Date(now.getTime() - FOURTEEN_DAYS_MS);

  // Step 4: Parallel fetch from all 4 point sources.
  const sourceCalls: Array<[PointSource, Promise<RawPointEvent[]>]> = [
    ["checkins",               _deps.fetchCheckinPoints(workspaceId, teamId, memberIds, since, now)],
    ["initiative_transitions", _deps.fetchInitiativeTransitionPoints(workspaceId, teamId, memberIds, since, now)],
    ["pr_merges",              _deps.fetchPrMergePoints(workspaceId, teamId, memberIds, since, now)],
    ["misc_audit",             _deps.fetchMiscAuditPoints(workspaceId, teamId, memberIds, since, now)],
  ];

  const settled = await Promise.allSettled(sourceCalls.map(([, p]) => p));

  // Step 5: Collect events; track failed sources for degraded envelope.
  const events: RawPointEvent[] = [];
  const degradedSources: PointSource[] = [];
  for (let i = 0; i < settled.length; i++) {
    const [sourceName] = sourceCalls[i];
    const outcome = settled[i];
    if (outcome.status === "fulfilled") {
      events.push(...outcome.value);
    } else {
      degradedSources.push(sourceName);
      console.warn(`[team-momentum] source "${sourceName}" failed:`, outcome.reason);
    }
  }

  // Step 6: Score, sort, and slice.
  let mates = bucketizeAndScore(members, events, now);
  mates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const limit = Math.min(MAX_LIMIT, opts.limit ?? DEFAULT_LIMIT);
  mates = mates.slice(0, limit);

  // Step 7: Build result envelope.
  const result: ComputeTeamMomentumResult = { mates, totalCount };
  if (degradedSources.length > 0) {
    result.degraded = { sources: degradedSources };
  }
  return result;
}
