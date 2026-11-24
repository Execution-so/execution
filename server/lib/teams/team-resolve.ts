// Team resolution helpers used by the staleness-trigger fan-out.
//
// Two narrow read queries used after a check-in / initiative / plan write to
// figure out which team-dashboard narratives need to be marked stale:
//
//   getTeamForKr(krId) — KR → objective → plan.teamId
//   getActiveUserIdsForTeam(teamId) — members of a team (user_team_roles)
//
// These could live in server/storage.ts but they're isolated and only used by
// the pace-narrative staleness path, so keep them co-located for testability.
//
// Use ../../../db (not ../db/./db) so the vitest db-stub alias does NOT match
// — these helpers run against the real DB. See vitest.config.ts comment.
import { db } from "../../../server/db";
import { keyResults, objectives, plans, userTeamRoles } from "@shared/schema";
import { eq } from "drizzle-orm";

/**
 * Resolve the team that owns a given key result by walking
 * KR → objective → plan → plan.teamId.
 *
 * Returns null when the KR doesn't exist or when the owning plan is not
 * scoped to a team (legacy/company-wide plan without teamId).
 */
export async function getTeamForKr(krId: string): Promise<string | null> {
  const rows = await db
    .select({ teamId: plans.teamId })
    .from(keyResults)
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .where(eq(keyResults.id, krId))
    .limit(1);
  return rows[0]?.teamId ?? null;
}

/**
 * Return all user IDs that are currently members of the given team via
 * user_team_roles. There's no soft-delete on this table — every row is an
 * active membership — so a simple select is correct.
 */
export async function getActiveUserIdsForTeam(
  teamId: string
): Promise<string[]> {
  const rows = await db
    .select({ userId: userTeamRoles.userId })
    .from(userTeamRoles)
    .where(eq(userTeamRoles.teamId, teamId));
  return rows.map((r) => r.userId);
}
