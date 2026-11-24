import { db } from "../../db";
import { userTeamRoles, teams } from "../../../shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import { getDefaultTeam } from "../../storage";

export type WorkspaceRole = "owner" | "admin" | "editor" | "viewer";

export class TeamAccessError extends Error {
  constructor(public readonly code: "TEAM_REQUIRED" | "NO_COMPANY_TEAM" | "FORBIDDEN" | "NOT_FOUND_IN_WORKSPACE") {
    super(code);
    this.name = "TeamAccessError";
  }
}

const ADMIN_ROLES = new Set<WorkspaceRole>(["owner", "admin"]);

export function canAssignToTeamPure(
  workspaceRole: WorkspaceRole,
  userTeamIds: string[],
  targetTeamId: string,
): boolean {
  if (workspaceRole === "viewer") return false;
  if (ADMIN_ROLES.has(workspaceRole)) return true;
  return userTeamIds.includes(targetTeamId);
}

export function resolveDefaultTeamIdPure(
  workspaceRole: WorkspaceRole,
  userTeamIds: string[],
  companyDefaultTeamId: string,
): string {
  if (ADMIN_ROLES.has(workspaceRole)) return companyDefaultTeamId;
  if (userTeamIds.length === 0) return companyDefaultTeamId;
  if (userTeamIds.length === 1) return userTeamIds[0];
  throw new TeamAccessError("TEAM_REQUIRED");
}

/**
 * Returns the list of team IDs the user belongs to in this workspace.
 */
export async function getUserTeamIds(
  userId: string,
  workspaceId: string,
): Promise<string[]> {
  const rows = await db
    .select({ teamId: userTeamRoles.teamId })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.userId, userId),
        eq(teams.workspaceId, workspaceId),
      ),
    );
  return rows.map((r) => r.teamId);
}

/**
 * Returns the user's team memberships in this workspace with name + isDefault.
 * Used by Pace to enumerate "YOUR TEAMS" separately from the full workspace list.
 */
export async function getUserTeamsDetail(
  userId: string,
  workspaceId: string,
): Promise<Array<{ id: string; name: string; isDefault: boolean }>> {
  const rows = await db
    .select({
      id: teams.id,
      name: teams.name,
      isDefault: teams.isDefault,
    })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.userId, userId),
        eq(teams.workspaceId, workspaceId),
      ),
    );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    isDefault: Boolean(r.isDefault),
  }));
}

/**
 * DB-using wrapper: checks if the user can assign work to this team.
 */
export async function canAssignToTeam(
  userId: string,
  workspaceId: string,
  workspaceRole: WorkspaceRole,
  targetTeamId: string,
): Promise<boolean> {
  if (workspaceRole === "viewer") return false;
  // An owner or admin can assign to any team of THIS workspace. Without the
  // lookup a team id from another workspace passed straight through, and a
  // plan or initiative could be filed under someone else's team.
  if (ADMIN_ROLES.has(workspaceRole)) return isTeamInWorkspace(targetTeamId, workspaceId);
  const userTeamIds = await getUserTeamIds(userId, workspaceId);
  return canAssignToTeamPure(workspaceRole, userTeamIds, targetTeamId);
}

/** Of these team ids, the ones that exist and belong to this workspace. */
export async function teamIdsInWorkspace(teamIds: string[], workspaceId: string): Promise<Set<string>> {
  if (teamIds.length === 0) return new Set();
  const rows = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(inArray(teams.id, teamIds), eq(teams.workspaceId, workspaceId)));
  return new Set(rows.map((r) => r.id));
}

/** True when the team exists and belongs to this workspace. */
export async function isTeamInWorkspace(teamId: string, workspaceId: string): Promise<boolean> {
  return (await teamIdsInWorkspace([teamId], workspaceId)).has(teamId);
}

/**
 * Asserts that a caller can READ a team's data (e.g., per-team momentum,
 * Pace-narrative-on-rail, future /teams/:teamId/* surfaces).
 *
 * Three paths:
 * 1. Workspace owner / admin: always allowed (no DB query).
 * 2. Member of the target team (any role): allowed.
 * 3. Anyone else: throws TeamAccessError("FORBIDDEN").
 *
 * Also enforces D1: validates that the teamId actually belongs to the
 * workspaceId. A cross-workspace teamId throws TeamAccessError("NOT_FOUND_IN_WORKSPACE").
 */
export async function assertCanReadTeam(
  workspaceId: string,
  teamId: string,
  userId: string,
  workspaceRole: WorkspaceRole,
): Promise<void> {
  if (ADMIN_ROLES.has(workspaceRole)) {
    // Admin still must pass a teamId that exists in THIS workspace (D1).
    const teamRows = await db
      .select({ id: teams.id, workspaceId: teams.workspaceId })
      .from(teams)
      .where(and(eq(teams.id, teamId), eq(teams.workspaceId, workspaceId)))
      .limit(1);
    if (teamRows.length === 0) {
      throw new TeamAccessError("NOT_FOUND_IN_WORKSPACE");
    }
    return;
  }

  // Non-admin path - Task 3
  const rows = await db
    .select({ teamId: userTeamRoles.teamId, workspaceId: teams.workspaceId })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.userId, userId),
        eq(userTeamRoles.teamId, teamId),
        eq(teams.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    // For non-admins, we conflate "team doesn't exist in workspace" with
    // "you're not a member" - both return FORBIDDEN. The 404 path is admin-only.
    throw new TeamAccessError("FORBIDDEN");
  }
}

/**
 * DB-using wrapper: resolves the default team when the client omits teamId.
 * Throws Error("TEAM_REQUIRED") when a non-admin user is in multiple teams
 * and must pick explicitly. Caller should map this to a 400 response.
 */
export async function resolveDefaultTeamId(
  userId: string,
  workspaceId: string,
  workspaceRole: WorkspaceRole,
): Promise<string> {
  const companyTeam = await getDefaultTeam(workspaceId);
  if (!companyTeam) {
    throw new TeamAccessError("NO_COMPANY_TEAM");
  }
  if (ADMIN_ROLES.has(workspaceRole)) return companyTeam.id;
  const userTeamIds = await getUserTeamIds(userId, workspaceId);
  return resolveDefaultTeamIdPure(workspaceRole, userTeamIds, companyTeam.id);
}
