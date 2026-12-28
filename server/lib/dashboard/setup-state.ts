// getWorkspaceSetupState: the 4-step setup state machine for the Dashboard v3
// empty/welcome state. Returns four booleans (and an aggregate `isComplete`)
// that the dashboard uses to decide whether to render the activation hero or
// the populated dashboard.
//
// Distinct from server/lib/dashboard/activation.ts, which computes three
// post-setup engagement milestones (first check-in, integration, invite >=2).
// Setup-state checks happen earlier in the onboarding funnel:
//   1) reviewedDrafts:   at least one Plan with status='active' exists
//      (user approved Pace's drafted plans; drafts start as 'draft').
//   2) createdTeam:      at least one non-default Team exists. The
//      auto-created "Company" team has isDefault=true, so it doesn't count.
//      `teamStep` is false where the tier allows one team (Cloud Free,
//      self-host): the default team fills it, so the step could never be
//      done there. It is then left off the checklist and out of isComplete.
//   3) invitedTeammates: at least one non-owner workspace member OR at least
//      one outstanding invitation (pending = acceptedAt IS NULL AND
//      expiresAt > now()). userInvitations has no `status` column, so the
//      pending semantic is derived from those two timestamp columns.
//   4) connectedTools:   at least one Integration with status='active', or a
//      GitHub App installation (it lives in github_installations, not in
//      integrations, so it has its own check).
//      Note: the integration_status enum has values
//      ('active' | 'error' | 'disconnected'). There is NO 'connected' value;
//      'active' IS the connected state.
//
// db path: uses the bypass form "../../../server/db" (rather than "../db") on
// purpose: server/lib/dashboard/__mocks__/db-stub.ts is aliased to "../db"
// by vitest.config.ts for pure-fn tests of sibling files; this helper needs
// the real db at test time and in prod.
import { db } from "../../../server/db";
import {
  plans,
  teams,
  workspaceMembers,
  integrations,
  githubInstallations,
  userInvitations,
  users,
} from "../../../shared/schema";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { getWorkspaceTier } from "../billing/tier-guard";
import { getTierConfig } from "../billing/tier-config";

export interface WorkspaceSetupState {
  reviewedDrafts: boolean;
  createdTeam: boolean;
  invitedTeammates: boolean;
  connectedTools: boolean;
  /** The tier has room for a team beyond the default one, so the team step is on the checklist. */
  teamStep: boolean;
  isComplete: boolean;
}

export async function getWorkspaceSetupState(
  workspaceId: string
): Promise<WorkspaceSetupState> {
  const now = new Date();

  // Run all 6 existence checks in parallel, each a LIMIT 1.
  const [
    activePlan,
    nonDefaultTeam,
    nonOwnerMember,
    pendingInvite,
    activeIntegration,
    githubInstallation,
    tier,
  ] = await Promise.all([
    // 1) Active plan exists
    db
      .select({ x: sql<number>`1` })
      .from(plans)
      .where(and(eq(plans.workspaceId, workspaceId), eq(plans.status, "active")))
      .limit(1),

    // 2) Non-default team exists
    db
      .select({ x: sql<number>`1` })
      .from(teams)
      .where(
        and(eq(teams.workspaceId, workspaceId), eq(teams.isDefault, false))
      )
      .limit(1),

    // 3a) Non-owner person exists (an agent member is not a teammate, decision 0015)
    db
      .select({ x: sql<number>`1` })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          ne(workspaceMembers.role, "owner"),
          eq(users.kind, "person")
        )
      )
      .limit(1),

    // 3b) Outstanding invitation (no `status` column: pending = not accepted
    //     AND not expired).
    db
      .select({ x: sql<number>`1` })
      .from(userInvitations)
      .where(
        and(
          eq(userInvitations.workspaceId, workspaceId),
          isNull(userInvitations.acceptedAt),
          gt(userInvitations.expiresAt, now)
        )
      )
      .limit(1),

    // 4) Active (= connected) integration exists
    db
      .select({ x: sql<number>`1` })
      .from(integrations)
      .where(
        and(
          eq(integrations.workspaceId, workspaceId),
          eq(integrations.status, "active")
        )
      )
      .limit(1),

    // 4b) GitHub App installation exists
    db
      .select({ x: sql<number>`1` })
      .from(githubInstallations)
      .where(eq(githubInstallations.workspaceId, workspaceId))
      .limit(1),

    getWorkspaceTier(workspaceId),
  ]);

  const reviewedDrafts = activePlan.length > 0;
  const createdTeam = nonDefaultTeam.length > 0;
  const invitedTeammates = nonOwnerMember.length > 0 || pendingInvite.length > 0;
  const connectedTools = activeIntegration.length > 0 || githubInstallation.length > 0;
  const { maxTeams } = getTierConfig(tier);
  const teamStep = maxTeams === -1 || maxTeams > 1;
  const isComplete =
    reviewedDrafts && (createdTeam || !teamStep) && invitedTeammates && connectedTools;

  return {
    reviewedDrafts,
    createdTeam,
    invitedTeammates,
    connectedTools,
    teamStep,
    isComplete,
  };
}
