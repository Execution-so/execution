import { db } from "../../db";
import {
  initiatives,
  keyResults,
  objectives,
  plans,
  workspaceMembers,
  userTeamRoles,
  teams,
} from "../../../shared/schema";
import { and, eq } from "drizzle-orm";
import type { WorkspaceRole } from "../teams/team-access";

export interface CanEditInput {
  workspaceRole: WorkspaceRole | string;
  userTeamIds: string[];
  initiativeTeamId: string | null;
}

const ADMIN_ROLES = new Set<string>(["owner", "admin"]);

/**
 * Pure permission check: can this user edit an initiative on this team?
 *
 * Rules (mirrors canAssignToTeamPure in team-access.ts):
 * - owner / admin  → always allowed
 * - viewer         → never allowed
 * - editor         → allowed only if they are a member of the initiative's team
 * - null teamId    → denied for non-admins (legacy initiatives pre-teamId migration
 *   should only be edited by workspace owner/admin)
 */
export function canEditInitiativePure(input: CanEditInput): boolean {
  if (ADMIN_ROLES.has(input.workspaceRole)) return true;
  if (input.workspaceRole === "viewer") return false;
  if (input.initiativeTeamId === null) return false;
  return input.userTeamIds.includes(input.initiativeTeamId);
}

/**
 * DB-using wrapper: checks if the user can edit this initiative.
 * Returns false if the initiative doesn't exist, the user isn't a workspace
 * member, or the user lacks team permission.
 */
export async function canEditInitiative(
  userId: string,
  workspaceId: string,
  initiativeId: string
): Promise<boolean> {
  const [initiative] = await db
    .select({ teamId: initiatives.teamId })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.id, initiativeId),
        eq(initiatives.workspaceId, workspaceId)
      )
    );
  if (!initiative) return false;
  return canEditOnTeam(userId, workspaceId, initiative.teamId);
}

/**
 * The same rule for a Key Result, through its plan's team. Another
 * workspace's Key Result reads as missing (false).
 */
export async function canEditKeyResult(
  userId: string,
  workspaceId: string,
  keyResultId: string
): Promise<boolean> {
  const [kr] = await db
    .select({ teamId: plans.teamId })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(and(eq(keyResults.id, keyResultId), eq(plans.workspaceId, workspaceId)));
  if (!kr) return false;
  return canEditOnTeam(userId, workspaceId, kr.teamId);
}

async function canEditOnTeam(
  userId: string,
  workspaceId: string,
  teamId: string | null
): Promise<boolean> {
  const [member] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.userId, userId),
        eq(workspaceMembers.workspaceId, workspaceId)
      )
    );
  if (!member) return false;

  // Scope team memberships to this workspace (join through teams table) to
  // mirror getUserTeamIds() in team-access.ts.
  const teamRoles = await db
    .select({ teamId: userTeamRoles.teamId })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.userId, userId),
        eq(teams.workspaceId, workspaceId)
      )
    );

  return canEditInitiativePure({
    workspaceRole: member.role,
    userTeamIds: teamRoles.map((r) => r.teamId),
    initiativeTeamId: teamId,
  });
}
