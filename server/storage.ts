import { eq, and, asc, desc, sql, gt, gte, lte, lt, count, ne, isNull, inArray, or } from "drizzle-orm";
import { getTierConfig, type SubscriptionTier } from "./lib/billing/tier-config";
import { isWorkspaceLocked, lockedWorkspaceSql } from "./lib/billing/trial-manager";
import { db } from "./db";
import type { OnboardingSignalRun } from "@shared/onboarding-signals";
import { wouldCreateCycle } from "@shared/dependency-cycle";
import { stripDashes } from "@shared/pace-text";
import { filterUnmappedCommits, type CommitEvent, type MappingEntry } from "./lib/dashboard/unmapped-commits";
import { elapsedRatio } from "./lib/dates/elapsed-ratio";
import { calculateKRProgress } from "./lib/kr/live-status";
import { notifyActionProposed } from "./lib/notifications/action-proposed";
import {
  users,
  sessions,
  refreshTokens,
  workspaces,
  workspaceMembers,
  userInvitations,
  teams,
  userTeamRoles,
  plans,
  planMembers,
  objectives,
  keyResults,
  krCheckins,
  krRelationships,
  initiatives,
  initiativeAssignees,
  initiativeKrLinks,
  initiativeComments,
  notifications,
  notificationPreferences,
  alertDigestWatermarks,
  pulseConversations,
  pulseMessages,
  pulseInsights,
  driftFindings,
  githubInstallations,
  initiativeGithubMappings,
  velocitySnapshots,
  workspaceAiUsage,
  aiRequestLogs,
  betaFeedback,
  betaApplications,
  auditLogs,
  type User,
  type InsertUser,
  type Workspace,
  type InsertWorkspace,
  type WorkspaceMember,
  type InsertWorkspaceMember,
  type Team,
  type InsertTeam,
  type UserTeamRole,
  type InsertUserTeamRole,
  type Plan,
  type InsertPlan,
  type Objective,
  type InsertObjective,
  type KeyResult,
  type InsertKeyResult,
  type KrCheckin,
  type InsertKrCheckin,
  type KrRelationship,
  type InsertKrRelationship,
  type Initiative,
  type InsertInitiative,
  type Notification,
  type InsertNotification,
  type BetaApplication,
  type InsertBetaApplication,
  integrations,
  agentActions,
  type AgentAction,
  type InsertAgentAction,
  strategyRooms,
  strategyRoomParticipants,
  strategicDecisions,
  type StrategyRoom,
  type InsertStrategyRoom,
  type StrategyRoomParticipant,
  type InsertStrategyRoomParticipant,
  type StrategicDecision,
  type InsertStrategicDecision,
  strategyEvents,
  krPredictions,
  type KrPrediction,
  capacityForecasts,
  type CapacityForecast,
  strategySimulations,
  type StrategySimulation,
  type InsertStrategySimulation,
  workspaceApiKeys,
  type WorkspaceApiKey,
  type InsertWorkspaceApiKey,
  initiativeDependencies,
  integrationCatalog,
  type IntegrationCatalogEntry,
  workspaceSignals,
  type WorkspaceSignal,
  type InsertWorkspaceSignal,
  signalKrLinks,
  type SignalKrLink,
  type InsertSignalKrLink,
  trackedMetrics,
  type TrackedMetric,
  type InsertTrackedMetric,
} from "@shared/schema";
import type { ActionMapping } from "@shared/integration-catalog";
import { logStrategyEvent } from "./lib/strategy-graph/event-logger";
import type { ModelRole } from "./lib/ai/provider";
import { startOfUtcMonth, utcMonthKey } from "./lib/utc-month";

// ============================================================================
// USER OPERATIONS
// ============================================================================

export async function getUser(id: string): Promise<User | undefined> {
  const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return result[0];
}

/** Full names by user id, in one query. An unknown id is left out. */
export async function getUserNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

export async function getUserByEmail(email: string): Promise<User | undefined> {
  const result = await db
    .select()
    .from(users)
    .where(eq(users.email, email.toLowerCase()))
    .limit(1);
  return result[0];
}

export async function createUser(data: InsertUser): Promise<User> {
  const result = await db
    .insert(users)
    .values({
      ...data,
      email: data.email.toLowerCase(),
    })
    .returning();
  return result[0];
}

export async function updateUser(
  id: string,
  data: Partial<InsertUser>
): Promise<User | undefined> {
  const result = await db
    .update(users)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning();
  return result[0];
}

// Never writes status: a sign in must not bring back a deleted or suspended
// user (the callers refuse those first).
export async function updateUserLastLogin(id: string): Promise<void> {
  await db
    .update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, id));
}

/**
 * Ends every sign in a user holds: raises users.session_epoch, so requireAuth
 * and /refresh refuse every access token, refresh token and cookie session
 * issued from an earlier read (one issued in the same instant included), and
 * deletes the refresh token and cookie session rows. Returns the new epoch,
 * for a caller that signs the user in again right after.
 */
export async function endUserSessions(
  userId: string,
  tx: Pick<typeof db, "delete" | "update"> = db,
): Promise<number> {
  const [row] = await tx
    .update(users)
    .set({ sessionEpoch: sql`${users.sessionEpoch} + 1` })
    .where(eq(users.id, userId))
    .returning({ sessionEpoch: users.sessionEpoch });
  await tx.delete(refreshTokens).where(eq(refreshTokens.userId, userId));
  await tx.delete(sessions).where(sql`${sessions.sess}->>'userId' = ${userId}`);
  return row?.sessionEpoch ?? 0;
}

// ============================================================================
// WORKSPACE OPERATIONS
// ============================================================================

export async function getWorkspace(id: string): Promise<Workspace | undefined> {
  const result = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, id))
    .limit(1);
  return result[0];
}

export async function getWorkspaceBySlug(
  slug: string
): Promise<Workspace | undefined> {
  const result = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);
  return result[0];
}

export async function createWorkspace(data: InsertWorkspace): Promise<Workspace> {
  const result = await db.insert(workspaces).values(data).returning();
  return result[0];
}

export async function updateWorkspace(
  id: string,
  data: Partial<InsertWorkspace>
): Promise<Workspace | undefined> {
  const result = await db
    .update(workspaces)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(workspaces.id, id))
    .returning();
  return result[0];
}

/**
 * A workspace row as a member's browser may see it. The BYOK key (encrypted),
 * the model policy and the Stripe customer and subscription ids stay on the server: the model
 * settings read their own owner and admin route, and billing goes through its
 * own routes.
 */
export function clientWorkspace<T extends Workspace>(row: T) {
  const { modelApiKeyEncrypted: _key, modelPolicy: _policy, stripeCustomerId: _stripe, stripeSubscriptionId: _sub, ...rest } = row;
  return rest;
}

export async function getUserWorkspaces(userId: string) {
  const result = await db
    .select({ workspace: workspaces, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, userId));
  // features and maxTeams: what the tier allows here (self-host aware), so the
  // client can skip calls the server would refuse and say why.
  return result.map((r) => {
    const { features, maxTeams } = getTierConfig((r.workspace.subscriptionTier || "free") as SubscriptionTier);
    // locked: trial ended unpaid (decision 0016); sign in lands such a workspace in the app.
    return { ...clientWorkspace(r.workspace), role: r.role, features, maxTeams, locked: isWorkspaceLocked(r.workspace) };
  });
}

// ============================================================================
// WORKSPACE MEMBER OPERATIONS
// ============================================================================

export async function getWorkspaceMember(
  workspaceId: string,
  userId: string
): Promise<WorkspaceMember | undefined> {
  const result = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId)
      )
    )
    .limit(1);
  return result[0];
}

/**
 * The member row plus the workspace's trial columns, in one query: the
 * workspace middleware reads both on every request (trial end lock).
 */
export async function getWorkspaceMemberWithTrial(workspaceId: string, userId: string) {
  const [row] = await db
    .select({
      member: workspaceMembers,
      subscriptionTier: workspaces.subscriptionTier,
      trialEndsAt: workspaces.trialEndsAt,
      trialConverted: workspaces.trialConverted,
      stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  return row;
}

export async function addWorkspaceMember(
  data: InsertWorkspaceMember
): Promise<WorkspaceMember> {
  const result = await db.insert(workspaceMembers).values(data).returning();
  return result[0];
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  role: "owner" | "admin" | "editor" | "viewer"
): Promise<WorkspaceMember | undefined> {
  const result = await db
    .update(workspaceMembers)
    .set({ role })
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId)
      )
    )
    .returning();
  return result[0];
}

export async function removeWorkspaceMember(
  workspaceId: string,
  userId: string
): Promise<void> {
  await db
    .delete(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId)
      )
    );
}

export async function getWorkspaceMembers(workspaceId: string) {
  return db
    .select({
      member: workspaceMembers,
      user: users,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId));
}

// ============================================================================
// TEAM OPERATIONS
// ============================================================================

export async function getTeam(id: string): Promise<Team | undefined> {
  const result = await db.select().from(teams).where(eq(teams.id, id)).limit(1);
  return result[0];
}

export async function getWorkspaceTeams(workspaceId: string): Promise<Team[]> {
  return db
    .select()
    .from(teams)
    .where(eq(teams.workspaceId, workspaceId))
    .orderBy(teams.orderIndex);
}

export async function getDefaultTeam(workspaceId: string): Promise<Team | undefined> {
  const result = await db
    .select()
    .from(teams)
    .where(
      and(eq(teams.workspaceId, workspaceId), eq(teams.isDefault, true))
    )
    .limit(1);
  return result[0];
}

export async function createTeam(data: InsertTeam): Promise<Team> {
  const result = await db.insert(teams).values(data).returning();
  return result[0];
}

export async function createDefaultTeam(workspaceId: string): Promise<Team> {
  return createTeam({
    workspaceId,
    name: "Company",
    description: "Company-level OKRs and strategy",
    color: "#6366f1",
    isDefault: true,
    orderIndex: 0,
  });
}

/**
 * Find a workspace team by name (case-insensitive, trimmed) or create it.
 * Idempotent across onboarding refine re-runs. Resolves the create race via
 * the team_workspace_name_unique constraint: on a unique violation, re-read.
 * Name is clamped to 100 chars before insert to stay within varchar(255) with
 * a generous human team-name bound even if the LLM emits a long string.
 */
export async function findOrCreateTeamByName(
  workspaceId: string,
  rawName: string,
  /** Asked only when the team does not exist yet. False returns the default team instead of creating one. */
  mayCreate: () => Promise<boolean> = async () => true,
): Promise<Team> {
  const name = rawName.trim().slice(0, 100);
  const existing = await db
    .select()
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), sql`lower(${teams.name}) = lower(${name})`))
    .limit(1);
  if (existing[0]) return existing[0];

  if (!(await mayCreate())) {
    const fallback = await getDefaultTeam(workspaceId);
    if (fallback) return fallback;
  }

  try {
    return await createTeam({ workspaceId, name });
  } catch (err: any) {
    // Unique violation (23505) — another concurrent create won; re-read.
    if (err?.code !== "23505") throw err;
    const reread = await db
      .select()
      .from(teams)
      .where(and(eq(teams.workspaceId, workspaceId), sql`lower(${teams.name}) = lower(${name})`))
      .limit(1);
    if (reread[0]) return reread[0];
    throw err;
  }
}

async function updateTeam(
  id: string,
  data: Partial<Omit<InsertTeam, "workspaceId">>
): Promise<Team | undefined> {
  const result = await db
    .update(teams)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(teams.id, id))
    .returning();
  return result[0];
}

async function deleteTeam(id: string): Promise<void> {
  const team = await getTeam(id);
  if (team?.isDefault) {
    throw new Error("Cannot delete the default team");
  }
  await db.delete(teams).where(eq(teams.id, id));
}

// ============================================================================
// USER-TEAM ROLE OPERATIONS
// ============================================================================

export async function getUserTeamRole(
  userId: string,
  teamId: string
): Promise<UserTeamRole | undefined> {
  const result = await db
    .select()
    .from(userTeamRoles)
    .where(
      and(eq(userTeamRoles.userId, userId), eq(userTeamRoles.teamId, teamId))
    )
    .limit(1);
  return result[0];
}

export async function getUserTeams(userId: string, workspaceId: string) {
  return db
    .select({
      teamRole: userTeamRoles,
      team: teams,
    })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(
        eq(userTeamRoles.userId, userId),
        eq(teams.workspaceId, workspaceId)
      )
    )
    .orderBy(teams.orderIndex);
}

/**
 * Returns the simplified { teamId, role } list for a user in a workspace.
 * Used by the For-You aggregator's `canApproveAction` filter.
 */
export async function getUserTeamsWithRoles(
  userId: string,
  workspaceId: string,
): Promise<Array<{ teamId: string; role: "lead" | "editor" | "viewer" }>> {
  const rows = await db
    .select({ teamId: userTeamRoles.teamId, role: userTeamRoles.role })
    .from(userTeamRoles)
    .innerJoin(teams, eq(userTeamRoles.teamId, teams.id))
    .where(
      and(eq(userTeamRoles.userId, userId), eq(teams.workspaceId, workspaceId)),
    );
  return rows as any;
}

export async function getTeamMembers(teamId: string) {
  return db
    .select({
      teamRole: userTeamRoles,
      user: users,
    })
    .from(userTeamRoles)
    .innerJoin(users, eq(userTeamRoles.userId, users.id))
    .where(eq(userTeamRoles.teamId, teamId));
}

export async function addUserToTeam(data: InsertUserTeamRole): Promise<UserTeamRole> {
  // Upsert: if user already in team, update their role instead of creating a duplicate
  const result = await db
    .insert(userTeamRoles)
    .values(data)
    .onConflictDoUpdate({
      target: [userTeamRoles.userId, userTeamRoles.teamId],
      set: { role: data.role },
    })
    .returning();
  return result[0];
}

export async function updateUserTeamRole(
  userId: string,
  teamId: string,
  role: "lead" | "editor" | "viewer"
): Promise<UserTeamRole | undefined> {
  const result = await db
    .update(userTeamRoles)
    .set({ role })
    .where(
      and(eq(userTeamRoles.userId, userId), eq(userTeamRoles.teamId, teamId))
    )
    .returning();
  return result[0];
}

export async function removeUserFromTeam(
  userId: string,
  teamId: string
): Promise<void> {
  await db
    .delete(userTeamRoles)
    .where(
      and(eq(userTeamRoles.userId, userId), eq(userTeamRoles.teamId, teamId))
    );
}

export async function setUserPrimaryTeam(
  userId: string,
  workspaceId: string,
  teamId: string
): Promise<void> {
  // Clear existing primary team in this workspace
  const userTeamsInWorkspace = await getUserTeams(userId, workspaceId);
  for (const ut of userTeamsInWorkspace) {
    if (ut.teamRole.isPrimaryTeam) {
      await db
        .update(userTeamRoles)
        .set({ isPrimaryTeam: false })
        .where(eq(userTeamRoles.id, ut.teamRole.id));
    }
  }
  // Set new primary team
  await db
    .update(userTeamRoles)
    .set({ isPrimaryTeam: true })
    .where(
      and(eq(userTeamRoles.userId, userId), eq(userTeamRoles.teamId, teamId))
    );
}

// ============================================================================
// PLAN OPERATIONS
// ============================================================================

export async function getPlan(id: string): Promise<Plan | undefined> {
  const result = await db.select().from(plans).where(eq(plans.id, id)).limit(1);
  return result[0];
}

export async function getWorkspacePlans(
  workspaceId: string,
  opts?: { teamId?: string }
): Promise<Plan[]> {
  const conditions = [eq(plans.workspaceId, workspaceId)];
  if (opts?.teamId) {
    conditions.push(eq(plans.teamId, opts.teamId));
  }
  return db
    .select()
    .from(plans)
    .where(and(...conditions))
    .orderBy(plans.orderIndex);
}

/**
 * Returns one row per plan in the workspace with a real, plan-scoped initiative
 * count via the existing `plans → objectives → key_results → initiative_kr_links
 * → initiatives` join chain (counted DISTINCT to avoid fan-out double-count when
 * an initiative links to multiple KRs in the same plan).
 *
 * Rationale (Task 8 of phase-c1-settings plan): the previous PlansHeader header
 * count used `initiative.teamId === plan.teamId` as a proxy. That proxy
 * overcounts for plans without a team and undercounts for cross-team
 * initiatives. EXPLAIN ANALYZE on dev (a dev workspace, 8 plans, 5 initiatives)
 * showed cost=14.81, 3ms execution, all index scans on the JOIN chain — no
 * missing indexes.
 */
export async function getInitiativeCountsByPlan(
  workspaceId: string
): Promise<{ planId: string; count: number }[]> {
  const rows = await db
    .select({
      planId: plans.id,
      count: sql<number>`COUNT(DISTINCT ${initiatives.id})::int`,
    })
    .from(plans)
    .leftJoin(objectives, eq(objectives.planId, plans.id))
    .leftJoin(keyResults, eq(keyResults.objectiveId, objectives.id))
    .leftJoin(initiativeKrLinks, eq(initiativeKrLinks.keyResultId, keyResults.id))
    .leftJoin(initiatives, eq(initiatives.id, initiativeKrLinks.initiativeId))
    .where(eq(plans.workspaceId, workspaceId))
    .groupBy(plans.id);

  return rows.map((r) => ({ planId: r.planId, count: Number(r.count) }));
}

export async function getUserVisiblePlans(
  workspaceId: string,
  userId: string,
  workspaceRole: string,
  opts?: { teamId?: string }
): Promise<Plan[]> {
  // Workspace owners/admins see all plans
  if (workspaceRole === "owner" || workspaceRole === "admin") {
    return getWorkspacePlans(workspaceId, opts);
  }

  // If filtering by specific team, just filter
  if (opts?.teamId) {
    return getWorkspacePlans(workspaceId, opts);
  }

  // Otherwise, get user's team IDs and show: team plans + unassigned plans + own plans
  const userTeamsResult = await getUserTeams(userId, workspaceId);
  const userTeamIds = userTeamsResult.map((ut) => ut.team.id);

  if (userTeamIds.length === 0) {
    // User in no teams — show unassigned plans + own plans
    return db
      .select()
      .from(plans)
      .where(
        and(
          eq(plans.workspaceId, workspaceId),
          sql`(${plans.teamId} IS NULL OR ${plans.ownerId} = ${userId})`
        )
      )
      .orderBy(plans.orderIndex);
  }

  return db
    .select()
    .from(plans)
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        sql`(${plans.teamId} IN (${sql.join(userTeamIds.map(id => sql`${id}`), sql`, `)}) OR ${plans.teamId} IS NULL OR ${plans.ownerId} = ${userId})`
      )
    )
    .orderBy(plans.orderIndex);
}

export async function createPlan(data: InsertPlan): Promise<Plan> {
  const result = await db.insert(plans).values(data).returning();
  const plan = result[0];
  logStrategyEvent({
    workspaceId: plan.workspaceId,
    eventType: "plan_created",
    entityType: "plan",
    entityId: plan.id,
    userId: plan.ownerId,
    teamId: plan.teamId ?? undefined,
    source: "manual",
    payload: { name: plan.name, status: plan.status },
  });
  return plan;
}

async function updatePlan(
  id: string,
  data: Partial<InsertPlan>
): Promise<Plan | undefined> {
  const result = await db
    .update(plans)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(plans.id, id))
    .returning();
  const plan = result[0];
  if (plan && data.status) {
    const eventType = data.status === "completed" ? "plan_completed" as const
      : data.status === "archived" ? "plan_archived" as const
      : null;
    if (eventType) {
      logStrategyEvent({
        workspaceId: plan.workspaceId,
        eventType,
        entityType: "plan",
        entityId: plan.id,
        userId: plan.ownerId,
        teamId: plan.teamId ?? undefined,
        source: "manual",
        payload: { name: plan.name, newStatus: data.status },
      });
    }
  }
  return plan;
}

async function deletePlan(id: string): Promise<void> {
  await db.delete(plans).where(eq(plans.id, id));
}

/**
 * Phase 2 — fully tear down an onboarding draft plan, including the workspace-
 * scoped initiatives that were created alongside it. Used by /discard and by
 * persistOnboardingStrategy when a refine drafts again.
 *
 * Plain `deletePlan(id)` only cascades to objectives/KRs/initiative_kr_links
 * (which all reference the plan transitively). Initiatives are workspace-scoped,
 * so they survive a plain plan delete and orphan in the workspace. This helper
 * deletes them first, then the plan.
 *
 * Wrap both deletes in a transaction so a partial failure can't leave the plan
 * gone but the initiatives still around (or vice versa).
 */
/**
 * Hard-deletes an onboarding DRAFT plan and the initiatives linked to its KRs.
 * Returns false and touches nothing when the plan is missing or not a draft:
 * persistOnboardingStrategy calls this by plan NAME on every OKR-gen re-run,
 * and before this guard an adopted (active) "12-Month Strategy" was wiped
 * along with its initiatives (P1 data-loss item, 2026-08-25).
 */
export async function deleteOnboardingDraftPlan(planId: string): Promise<boolean> {
  // 0. Status guard - the only callers are the onboarding refine/discard flows,
  //    and neither may ever cascade-delete a plan the user has adopted.
  const [target] = await db
    .select({ status: plans.status })
    .from(plans)
    .where(eq(plans.id, planId))
    .limit(1);
  if (!target || target.status !== "draft") return false;

  // 1. Find initiative IDs linked to this plan's KRs via initiativeKrLinks.
  const linkedInitiativeIds = await db
    .select({ id: initiatives.id })
    .from(initiatives)
    .innerJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
    .innerJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .where(eq(objectives.planId, planId));

  // 2. Delete them + the plan in one transaction.
  await db.transaction(async (tx) => {
    if (linkedInitiativeIds.length > 0) {
      await tx
        .delete(initiatives)
        .where(inArray(initiatives.id, linkedInitiativeIds.map((r) => r.id)));
    }
    await tx.delete(plans).where(eq(plans.id, planId));
  });
  return true;
}

// ============================================================================
// OBJECTIVE OPERATIONS
// ============================================================================

async function getObjective(id: string): Promise<Objective | undefined> {
  const result = await db
    .select()
    .from(objectives)
    .where(eq(objectives.id, id))
    .limit(1);
  return result[0];
}

export async function getPlanObjectives(planId: string): Promise<Objective[]> {
  return db
    .select()
    .from(objectives)
    .where(eq(objectives.planId, planId))
    .orderBy(objectives.orderIndex);
}

export async function createObjective(data: InsertObjective): Promise<Objective> {
  const result = await db.insert(objectives).values(data).returning();
  const obj = result[0];
  // Look up plan for workspace context
  const plan = await db.select().from(plans).where(eq(plans.id, obj.planId)).limit(1);
  if (plan[0]) {
    logStrategyEvent({
      workspaceId: plan[0].workspaceId,
      eventType: "okr_created",
      entityType: "objective",
      entityId: obj.id,
      userId: obj.ownerId ?? plan[0].ownerId,
      teamId: plan[0].teamId ?? undefined,
      source: "manual",
      payload: { title: obj.title, planId: obj.planId },
    });
  }
  return obj;
}

async function updateObjective(
  id: string,
  data: Partial<InsertObjective>
): Promise<Objective | undefined> {
  const result = await db
    .update(objectives)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(objectives.id, id))
    .returning();
  return result[0];
}

async function deleteObjective(id: string): Promise<void> {
  await db.delete(objectives).where(eq(objectives.id, id));
}

// ============================================================================
// KEY RESULT OPERATIONS
// ============================================================================

async function getKeyResult(id: string): Promise<KeyResult | undefined> {
  const result = await db
    .select()
    .from(keyResults)
    .where(eq(keyResults.id, id))
    .limit(1);
  return result[0];
}

export async function getObjectiveKeyResults(
  objectiveId: string
): Promise<KeyResult[]> {
  return db
    .select()
    .from(keyResults)
    .where(eq(keyResults.objectiveId, objectiveId))
    .orderBy(keyResults.orderIndex);
}

export async function createKeyResult(data: InsertKeyResult): Promise<KeyResult> {
  const result = await db.insert(keyResults).values(data).returning();
  const kr = result[0];
  // Look up objective → plan for workspace context
  const obj = await db.select().from(objectives).where(eq(objectives.id, kr.objectiveId)).limit(1);
  if (obj[0]) {
    const plan = await db.select().from(plans).where(eq(plans.id, obj[0].planId)).limit(1);
    if (plan[0]) {
      logStrategyEvent({
        workspaceId: plan[0].workspaceId,
        eventType: "okr_created",
        entityType: "key_result",
        entityId: kr.id,
        userId: kr.ownerId,
        teamId: plan[0].teamId ?? undefined,
        source: "manual",
        payload: { title: kr.title, objectiveId: kr.objectiveId, target: kr.target, baseline: kr.baseline },
      });
    }
  }
  return kr;
}

async function updateKeyResult(
  id: string,
  data: Partial<InsertKeyResult>
): Promise<KeyResult | undefined> {
  const oldKr = await getKeyResult(id);
  const result = await db
    .update(keyResults)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(keyResults.id, id))
    .returning();
  const kr = result[0];
  if (kr && oldKr) {
    const obj = await db.select().from(objectives).where(eq(objectives.id, kr.objectiveId)).limit(1);
    if (obj[0]) {
      const plan = await db.select().from(plans).where(eq(plans.id, obj[0].planId)).limit(1);
      if (plan[0]) {
        logStrategyEvent({
          workspaceId: plan[0].workspaceId,
          eventType: "okr_modified",
          entityType: "key_result",
          entityId: kr.id,
          userId: kr.ownerId,
          teamId: plan[0].teamId ?? undefined,
          source: "manual",
          payload: {
            title: kr.title,
            changes: Object.keys(data),
            oldStatus: oldKr.status,
            newStatus: kr.status,
            oldValue: oldKr.currentValue,
            newValue: kr.currentValue,
          },
        });
      }
    }
  }
  return kr;
}

async function deleteKeyResult(id: string): Promise<void> {
  await db.delete(keyResults).where(eq(keyResults.id, id));
}

export { calculateKRProgress };

/** The KR status enum union, derived from the schema so it can't drift. */
export type KrStatus = KeyResult["status"];

/**
 * Auto-derive a KR's status from its progress vs. how far through the plan
 * period we are (CLAUDE.md "KR Auto-Status"). Used by createKRCheckin when a
 * check-in carries no explicit status. Pure — no I/O.
 *
 * Order: `achieved` (target reached) → time-vs-progress (`on_track` / `at_risk`
 * / `behind`). At/below baseline reads `behind` once any time has elapsed
 * (`on_track` only at the exact period start). `not_started` is returned ONLY
 * in the no-period-dates fallback with zero progress.
 */
export function computeAutoStatus(
  baseline: number,
  target: number,
  current: number,
  planStart: string | Date | null | undefined,
  planEnd: string | Date | null | undefined,
  now: Date,
): KrStatus {
  const progress = calculateKRProgress(baseline, target, current); // 0..100, clamped + directional
  if (progress >= 100) return "achieved";

  let elapsed: number | null = null;
  if (planStart && planEnd) {
    const start = new Date(planStart as unknown as string);
    const end = new Date(planEnd as unknown as string);
    if (end.getTime() > start.getTime()) {
      elapsed = elapsedRatio(start, end, now);
    }
  }
  if (elapsed === null) return progress > 0 ? "on_track" : "not_started";

  const p = progress / 100;
  if (p >= elapsed) return "on_track";
  if (p >= elapsed * 0.7) return "at_risk";
  return "behind";
}

// Compute objective progress and status from child key results
export function computeObjectiveProgress(krs: Array<{
  weight: string | null;
  baseline: string | null;
  target: string | null;
  currentValue: string | null;
  status: string;
}>): {
  progressPercentage: string;
  status: string;
} {
  if (krs.length === 0) {
    return { progressPercentage: "0", status: "not_started" };
  }

  let totalWeight = 0;
  let weightedProgress = 0;
  let allNotStarted = true;
  let anyBehind = false;
  let anyAtRisk = false;

  for (const kr of krs) {
    if (kr.status !== "not_started") allNotStarted = false;
    if (kr.status === "behind") anyBehind = true;
    if (kr.status === "at_risk") anyAtRisk = true;
    // Nobody measured it yet (its first check-in sets the baseline): there is
    // no progress to average, and counting it as 0 would invent one.
    if (kr.baseline == null || kr.currentValue == null) continue;
    const weight = parseFloat(kr.weight || "1") || 1;
    // Compute progress from baseline/target/current instead of trusting stored progressPercentage,
    // since KRs created outside check-ins may have stale progressPercentage values
    const baseline = parseFloat(kr.baseline);
    const target = parseFloat(kr.target || "0");
    const current = parseFloat(kr.currentValue);
    const progress = calculateKRProgress(baseline, target, current);
    totalWeight += weight;
    weightedProgress += weight * progress;
    if (progress > 0) allNotStarted = false;
  }

  const avgProgress = totalWeight > 0 ? weightedProgress / totalWeight : 0;
  const rounded = Math.min(100, Math.max(0, Math.round(avgProgress)));

  let status: string;
  if (allNotStarted) {
    status = "not_started";
  } else if (rounded >= 100) {
    status = "completed";
  } else if (anyBehind) {
    status = "behind";
  } else if (anyAtRisk) {
    status = "at_risk";
  } else {
    status = "on_track";
  }

  return { progressPercentage: String(rounded), status };
}

type PlanProgressRow = {
  planId: string;
  objectiveId: string;
  /** Null: the objective has no key results (the LEFT JOIN found none). */
  krId: string | null;
  weight: string | null;
  baseline: string | null;
  target: string | null;
  currentValue: string | null;
  status: string | null;
};

/**
 * A plan's progress, the way plan detail shows it: the mean of its objectives'
 * progress, each objective computed from its key results. Pure, no I/O.
 * Takes one row per (objective, key result); a plan with no objectives is absent.
 */
export function plansProgressFromRows(rows: PlanProgressRow[]): Map<string, string> {
  const byPlan = new Map<string, Map<string, PlanProgressRow[]>>();
  for (const row of rows) {
    const objectivesOfPlan = byPlan.get(row.planId) ?? new Map<string, PlanProgressRow[]>();
    byPlan.set(row.planId, objectivesOfPlan);
    const krs = objectivesOfPlan.get(row.objectiveId) ?? [];
    objectivesOfPlan.set(row.objectiveId, krs);
    if (row.krId) krs.push(row);
  }
  const out = new Map<string, string>();
  byPlan.forEach((objectivesOfPlan, planId) => {
    let sum = 0;
    objectivesOfPlan.forEach((krs) => {
      sum += Number(computeObjectiveProgress(krs.map((kr) => ({ ...kr, status: kr.status ?? "not_started" }))).progressPercentage);
    });
    out.set(planId, String(Math.round(sum / objectivesOfPlan.size)));
  });
  return out;
}

/**
 * Progress for a list of plans, computed on read. `plans.progress_percentage`
 * is a stored column nothing maintains (it stays at its default of 0), so a
 * plan row's own value is never the truth: overlay it with this.
 */
export async function getPlansProgress(planIds: string[]): Promise<Map<string, string>> {
  if (planIds.length === 0) return new Map();
  const rows = await db
    .select({
      planId: objectives.planId,
      objectiveId: objectives.id,
      krId: keyResults.id,
      weight: keyResults.weight,
      baseline: keyResults.baseline,
      target: keyResults.target,
      currentValue: keyResults.currentValue,
      status: keyResults.status,
    })
    .from(objectives)
    .leftJoin(keyResults, eq(keyResults.objectiveId, objectives.id))
    .where(inArray(objectives.planId, planIds));
  return plansProgressFromRows(rows);
}

/** Plan rows with their real progress in place of the stored column. */
export async function withComputedProgress<T extends { id: string; progressPercentage: string | null }>(
  planRows: T[],
): Promise<T[]> {
  const progress = await getPlansProgress(planRows.map((p) => p.id));
  return planRows.map((p) => ({ ...p, progressPercentage: progress.get(p.id) ?? "0" }));
}

// ============================================================================
// KR CHECK-IN OPERATIONS
// ============================================================================

export type KrCheckinWithUser = KrCheckin & { userFullName: string | null };

/** A Key Result of another workspace has no check-ins, the same as a missing one. */
export async function getKRCheckins(keyResultId: string, workspaceId: string): Promise<KrCheckinWithUser[]> {
  const rows = await db
    .select({
      checkin: krCheckins,
      userFullName: users.fullName,
    })
    .from(krCheckins)
    .innerJoin(keyResults, eq(keyResults.id, krCheckins.keyResultId))
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .leftJoin(users, eq(users.id, krCheckins.userId))
    .where(and(eq(krCheckins.keyResultId, keyResultId), eq(plans.workspaceId, workspaceId)))
    .orderBy(desc(krCheckins.createdAt));
  return rows.map((r) => ({ ...r.checkin, userFullName: r.userFullName }));
}

export interface WorkspaceRecentCheckinRow {
  id: string;
  krTitle: string;
  teamName: string | null;
  /** Historically misnamed — this is the check-in AUTHOR's name (from krCheckins.userId join), not the KR owner. */
  ownerName: string | null;
  newValue: string;
  target: string | null;
  status: string | null;
  createdAt: Date;
  // Phase 4 (D5 codex finding #4): fields the Pace get_recent_checkins handler
  // needs. Additive — existing callers (dashboard-narrative, momentum page)
  // simply ignore these extra fields.
  keyResultId: string;
  previousValue: string | null;
  comment: string | null;
  /** Check-in author user ID — disambiguates from the misnamed `ownerName`. */
  userId: string | null;
}

/**
 * Most recent KR check-ins across an entire workspace (last 30 days, top N).
 * Joins through key_results → objectives → plans to scope by workspaceId
 * (kr_checkins itself has no workspace_id). Uses the check-in's status when
 * present (a check-in can override the KR's status mid-stream); otherwise
 * falls back to the parent KR's status.
 *
 * Phase 4: accepts optional filters for `keyResultId` and `ownerId` to support
 * the get_recent_checkins Pace tool. `ownerId` filters by CHECK-IN AUTHOR
 * (krCheckins.userId), matching how the existing `ownerName` field is
 * populated — NOT by KR-owner.
 */
export async function getWorkspaceRecentCheckins(
  workspaceId: string,
  limit = 10,
  windowDays = 30,
  opts?: { keyResultId?: string; ownerId?: string }
): Promise<WorkspaceRecentCheckinRow[]> {
  const windowStart = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const conditions = [
    eq(plans.workspaceId, workspaceId),
    sql`${krCheckins.createdAt} >= ${windowStart}`,
  ];
  if (opts?.keyResultId) conditions.push(eq(krCheckins.keyResultId, opts.keyResultId));
  if (opts?.ownerId) conditions.push(eq(krCheckins.userId, opts.ownerId));

  const rows = await db
    .select({
      id: krCheckins.id,
      newValue: krCheckins.newValue,
      checkinStatus: krCheckins.status,
      createdAt: krCheckins.createdAt,
      krTitle: keyResults.title,
      target: keyResults.target,
      krStatus: keyResults.status,
      teamName: teams.name,
      ownerName: users.fullName,
      // Phase 4 additive fields (D5):
      keyResultId: krCheckins.keyResultId,
      previousValue: krCheckins.previousValue,
      comment: krCheckins.comment,
      userId: krCheckins.userId,
    })
    .from(krCheckins)
    .innerJoin(keyResults, eq(keyResults.id, krCheckins.keyResultId))
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .leftJoin(users, eq(users.id, krCheckins.userId))
    .leftJoin(teams, eq(teams.id, plans.teamId))
    .where(and(...conditions))
    .orderBy(desc(krCheckins.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    krTitle: r.krTitle,
    teamName: r.teamName,
    ownerName: r.ownerName,
    newValue: String(r.newValue),
    target: r.target != null ? String(r.target) : null,
    status: r.checkinStatus ?? r.krStatus ?? null,
    createdAt: r.createdAt,
    keyResultId: r.keyResultId,
    previousValue: r.previousValue != null ? String(r.previousValue) : null,
    comment: r.comment ?? null,
    userId: r.userId,
  }));
}

export type InitiativeLeaderboardMode = "momentum" | "progress" | "at_risk";

export interface InitiativeLeaderboardRow {
  id: string;
  title: string;
  status: string;
  progressPct: number;
  /** 7-day KR-progress delta (sum of new_value - previous_value across linked KR's checkins, %-normalized). */
  momentumDelta: number;
  /** Latest drift-finding score for this initiative; 0 when no finding. */
  driftScore: number;
  teamLabel: string | null;
}

/**
 * Initiative leaderboard for the Momentum dashboard. Each mode applies a
 * different filter + ranking; all share the same row shape so the FE renders
 * `+N mom.` consistently regardless of which sort is active.
 *
 *   - momentum: all initiatives, rank by 7-day KR-progress delta DESC
 *   - progress: exclude completed/cancelled, rank by progressPercentage DESC
 *   - at_risk:  filter to blocked OR linked-KR in (at_risk, behind),
 *               rank by drift score DESC (0 last)
 */
export async function getInitiativeLeaderboard(
  workspaceId: string,
  mode: InitiativeLeaderboardMode,
  limit = 10
): Promise<InitiativeLeaderboardRow[]> {
  // 1. All non-cancelled initiatives in the workspace + their team name + a
  //    representative linked KR status (taking the worst — at_risk/behind
  //    beats on_track for the "at_risk" filter).
  const initRows = await db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      status: initiatives.status,
      progressPercentage: initiatives.progressPercentage,
      teamName: teams.name,
      krId: initiativeKrLinks.keyResultId,
      krStatus: keyResults.status,
    })
    .from(initiatives)
    .leftJoin(teams, eq(teams.id, initiatives.teamId))
    .leftJoin(
      initiativeKrLinks,
      eq(initiativeKrLinks.initiativeId, initiatives.id)
    )
    .leftJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        sql`${initiatives.status} <> 'cancelled'`
      )
    );

  // initiatives.kr is 1:1 via the API enforcement, but the leftJoin can still
  // duplicate if data drift creates >1 row. Dedupe by initiative id, keeping
  // the worst krStatus.
  const krStatusRank: Record<string, number> = {
    behind: 5,
    at_risk: 4,
    not_started: 3,
    on_track: 2,
    achieved: 1,
  };
  const seen = new Map<string, typeof initRows[number]>();
  for (const r of initRows) {
    const prev = seen.get(r.id);
    if (!prev) {
      seen.set(r.id, r);
    } else {
      const prevRank = krStatusRank[prev.krStatus ?? ""] ?? 0;
      const curRank = krStatusRank[r.krStatus ?? ""] ?? 0;
      if (curRank > prevRank) seen.set(r.id, r);
    }
  }
  const initiativeRows = Array.from(seen.values());
  const initiativeIds = initiativeRows.map((r) => r.id);
  const krIds = initiativeRows.map((r) => r.krId).filter((x): x is string => !!x);

  // 2. Compute the 7-day momentum delta for each KR (sum of new - previous
  //    over the window, normalized to a % delta against (target - baseline)).
  //    Skipped when there are no linked KRs.
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const deltaByKr = new Map<string, number>();
  if (krIds.length > 0) {
    const checkinRows = await db
      .select({
        krId: krCheckins.keyResultId,
        newValue: krCheckins.newValue,
        previousValue: krCheckins.previousValue,
      })
      .from(krCheckins)
      .where(
        and(
          inArray(krCheckins.keyResultId, krIds),
          sql`${krCheckins.createdAt} >= ${sevenDaysAgo}`
        )
      );

    const krMetaRows = await db
      .select({
        id: keyResults.id,
        baseline: keyResults.baseline,
        target: keyResults.target,
      })
      .from(keyResults)
      .where(inArray(keyResults.id, krIds));
    const krMeta = new Map(krMetaRows.map((r) => [r.id, r]));

    const rawDelta = new Map<string, number>();
    for (const c of checkinRows) {
      const cur = Number(c.newValue ?? 0);
      const prev = Number(c.previousValue ?? 0);
      rawDelta.set(c.krId, (rawDelta.get(c.krId) ?? 0) + (cur - prev));
    }
    for (const [krId, delta] of Array.from(rawDelta.entries())) {
      const meta = krMeta.get(krId);
      if (!meta) continue;
      const baseline = Number(meta.baseline ?? 0);
      const target = Number(meta.target ?? 0);
      const span = target - baseline;
      if (span === 0) {
        deltaByKr.set(krId, 0);
        continue;
      }
      // Sign-aware: for reduce-to-zero KRs (target < baseline) a negative raw
      // delta is positive momentum.
      const pct = (delta / span) * 100;
      deltaByKr.set(krId, Math.round(pct));
    }
  }

  // 3. Latest drift-finding score per initiative.
  const driftByInitiative = new Map<string, number>();
  if (initiativeIds.length > 0) {
    const driftRows = await db
      .select({
        initiativeId: driftFindings.initiativeId,
        driftScore: driftFindings.driftScore,
        computedAt: driftFindings.computedAt,
      })
      .from(driftFindings)
      .where(inArray(driftFindings.initiativeId, initiativeIds))
      .orderBy(desc(driftFindings.computedAt));
    for (const d of driftRows) {
      if (!d.initiativeId) continue;
      if (driftByInitiative.has(d.initiativeId)) continue; // first wins (most-recent)
      driftByInitiative.set(d.initiativeId, Math.round(Number(d.driftScore ?? 0)));
    }
  }

  // 4. Merge → filter + rank per mode → top N.
  const merged: InitiativeLeaderboardRow[] = initiativeRows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    progressPct: Math.round(Number(r.progressPercentage ?? 0)),
    momentumDelta: r.krId ? deltaByKr.get(r.krId) ?? 0 : 0,
    driftScore: driftByInitiative.get(r.id) ?? 0,
    teamLabel: r.teamName,
  }));

  let filtered: InitiativeLeaderboardRow[];
  if (mode === "progress") {
    filtered = merged.filter((r) => r.status !== "completed");
    filtered.sort((a, b) => b.progressPct - a.progressPct);
  } else if (mode === "at_risk") {
    // status=blocked OR linked KR is at_risk/behind. We dropped the krStatus
    // field on the way through merge — recover from the original initRows.
    const krStatusById = new Map<string, string | null>(
      initiativeRows.map((r) => [r.id, r.krStatus])
    );
    filtered = merged.filter((r) => {
      if (r.status === "blocked") return true;
      const ks = krStatusById.get(r.id);
      return ks === "at_risk" || ks === "behind";
    });
    filtered.sort((a, b) => b.driftScore - a.driftScore);
  } else {
    filtered = merged.slice();
    filtered.sort((a, b) => b.momentumDelta - a.momentumDelta);
  }

  return filtered.slice(0, limit);
}

export async function createKRCheckin(data: InsertKrCheckin): Promise<KrCheckin> {
  // R12: insert the checkin AND update the KR (current_value + progress + status)
  // atomically. The model-free DB work is a discrete pool op (no Anthropic call
  // inside the transaction — pool IRON RULE holds).
  const kr = await getKeyResult(data.keyResultId);

  // Fetch objective + plan UP FRONT: the plan's period feeds computeAutoStatus
  // (when no explicit status is passed) AND is reused for the post-commit event
  // log below — net zero extra queries vs. the old post-commit-only fetch.
  let objective: typeof objectives.$inferSelect | undefined;
  let plan: typeof plans.$inferSelect | undefined;
  if (kr) {
    objective = (
      await db.select().from(objectives).where(eq(objectives.id, kr.objectiveId)).limit(1)
    )[0];
    if (objective) {
      plan = (
        await db.select().from(plans).where(eq(plans.id, objective.planId)).limit(1)
      )[0];
    }
  }

  const checkin = await db.transaction(async (tx) => {
    const result = await tx.insert(krCheckins).values(data).returning();

    if (kr && kr.baseline === null) {
      // Nobody measured this Key Result before: its first check-in sets where it starts.
      await tx
        .update(keyResults)
        .set({
          baseline: String(data.newValue),
          currentValue: String(data.newValue),
          progressPercentage: "0",
          status: data.status ?? kr.status,
          updatedAt: new Date(),
        })
        .where(eq(keyResults.id, data.keyResultId));
    } else if (kr && kr.target === null) {
      // No target to measure progress against, but the value still moves.
      await tx
        .update(keyResults)
        .set({ currentValue: String(data.newValue), status: data.status ?? kr.status, updatedAt: new Date() })
        .where(eq(keyResults.id, data.keyResultId));
    } else if (kr) {
      const progress = calculateKRProgress(
        Number(kr.baseline),
        Number(kr.target),
        Number(data.newValue)
      );
      // Auto-derive status when the caller supplied none (all automated paths +
      // manual-without-status). `??` short-circuits computeAutoStatus when an
      // explicit status is present.
      const status = data.status ?? computeAutoStatus(
        Number(kr.baseline),
        Number(kr.target),
        Number(data.newValue),
        plan?.timePeriodStart,
        plan?.timePeriodEnd,
        new Date(),
      );
      await tx
        .update(keyResults)
        .set({
          currentValue: String(data.newValue),
          progressPercentage: String(progress),
          status,
          updatedAt: new Date(),
        })
        .where(eq(keyResults.id, data.keyResultId));
    }

    return result[0];
  });

  // Log checkin event (post-commit, fire-and-forget — a logging failure must
  // not roll back a committed checkin). Reuses the up-front objective + plan.
  if (kr && objective && plan) {
    logStrategyEvent({
      workspaceId: plan.workspaceId,
      eventType: "checkin_submitted",
      entityType: "checkin",
      entityId: checkin.id,
      userId: data.userId,
      teamId: plan.teamId ?? undefined,
      source: data.isAutomated ? "integration" : "manual",
      payload: {
        keyResultId: data.keyResultId,
        previousValue: data.previousValue,
        newValue: data.newValue,
        confidence: data.confidence,
      },
    });
  }

  return checkin;
}

// ============================================================================
// INITIATIVE OPERATIONS
// ============================================================================

export async function getInitiative(id: string): Promise<Initiative | undefined> {
  const result = await db
    .select()
    .from(initiatives)
    .where(eq(initiatives.id, id))
    .limit(1);
  return result[0];
}

/**
 * Phase 4: returns initiatives linked to a specific KR via initiativeKrLinks.
 * Used by get_kr_details to show what work is in flight on a given key result.
 */
export async function getWorkspaceInitiatives(
  workspaceId: string,
  opts?: { teamId?: string }
): Promise<
  (Initiative & {
    ownerName: string | null;
    ownerAvatarUrl: string | null;
    assignees: { userId: string; fullName: string; avatarUrl: string | null }[];
    keyResultIds: string[];
    primaryKrTitle: string | null;
  })[]
> {
  const conditions = [eq(initiatives.workspaceId, workspaceId)];
  if (opts?.teamId) {
    conditions.push(eq(initiatives.teamId, opts.teamId));
  }

  const initiativesResult = await db
    .select({
      id: initiatives.id,
      workspaceId: initiatives.workspaceId,
      teamId: initiatives.teamId,
      title: initiatives.title,
      description: initiatives.description,
      ownerId: initiatives.ownerId,
      status: initiatives.status,
      startDate: initiatives.startDate,
      endDate: initiatives.endDate,
      progressPercentage: initiatives.progressPercentage,
      weight: initiatives.weight,
      blockerReason: initiatives.blockerReason,
      externalLink: initiatives.externalLink,
      externalIntegrationType: initiatives.externalIntegrationType,
      externalIntegrationId: initiatives.externalIntegrationId,
      externalLastSyncedAt: initiatives.externalLastSyncedAt,
      createdAt: initiatives.createdAt,
      updatedAt: initiatives.updatedAt,
      ownerName: users.fullName,
      ownerAvatarUrl: users.avatarUrl,
    })
    .from(initiatives)
    .leftJoin(users, eq(initiatives.ownerId, users.id))
    .where(and(...conditions))
    .orderBy(desc(initiatives.createdAt));

  if (initiativesResult.length === 0) return [];

  // Batched N+1-safe assignee hydration: one query for all initiatives.
  const ids = initiativesResult.map((i) => i.id);
  const assigneeRows = await db
    .select({
      initiativeId: initiativeAssignees.initiativeId,
      userId: users.id,
      fullName: users.fullName,
      avatarUrl: users.avatarUrl,
    })
    .from(initiativeAssignees)
    .innerJoin(users, eq(initiativeAssignees.userId, users.id))
    .where(inArray(initiativeAssignees.initiativeId, ids));

  const byInitiative = new Map<
    string,
    { userId: string; fullName: string; avatarUrl: string | null }[]
  >();
  for (const row of assigneeRows) {
    const bucket = byInitiative.get(row.initiativeId) ?? [];
    bucket.push({
      userId: row.userId,
      fullName: row.fullName,
      avatarUrl: row.avatarUrl,
    });
    byInitiative.set(row.initiativeId, bucket);
  }

  // Batched N+1-safe KR-link hydration: one query for all initiatives. Mirrors
  // the JOIN pattern used in server/routes/pulse.ts:258-277 for Pace context.
  const krLinkRows = await db
    .select({
      initiativeId: initiativeKrLinks.initiativeId,
      krId: keyResults.id,
      krTitle: keyResults.title,
    })
    .from(initiativeKrLinks)
    .innerJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
    .where(inArray(initiativeKrLinks.initiativeId, ids))
    .orderBy(asc(initiativeKrLinks.createdAt), asc(keyResults.id));

  const krsByInitiative = new Map<string, { id: string; title: string }[]>();
  for (const row of krLinkRows) {
    const bucket = krsByInitiative.get(row.initiativeId) ?? [];
    bucket.push({ id: row.krId, title: row.krTitle });
    krsByInitiative.set(row.initiativeId, bucket);
  }

  return initiativesResult.map((i) => {
    const krs = krsByInitiative.get(i.id) ?? [];
    return {
      ...i,
      assignees: byInitiative.get(i.id) ?? [],
      keyResultIds: krs.map((k) => k.id),
      primaryKrTitle: krs[0]?.title ?? null,
    };
  });
}

/** The planning board also needs to persist its new link in this same transaction. */
export async function insertLinkedInitiative(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  data: InsertInitiative,
  keyResultIds: string[],
): Promise<Initiative> {
  const [row] = await tx.insert(initiatives).values({
    ...data, progressPercentage: data.status === "completed" ? "100" : "0",
  }).returning();
  for (const keyResultId of keyResultIds) {
    await tx.insert(initiativeKrLinks).values({ initiativeId: row.id, keyResultId });
  }
  return row;
}

export function recordInitiativeCreated(init: Initiative) {
  logStrategyEvent({
    workspaceId: init.workspaceId,
    eventType: "initiative_created",
    entityType: "initiative",
    entityId: init.id,
    userId: init.ownerId,
    source: "manual",
    payload: { title: init.title, status: init.status },
  });
}

/** Creates an initiative and its Key Result links together. */
export async function createInitiativeWithKrLinks(
  data: InsertInitiative,
  keyResultIds: string[],
): Promise<Initiative> {
  const init = await db.transaction(tx => insertLinkedInitiative(tx, data, keyResultIds));
  recordInitiativeCreated(init);
  return init;
}

export async function createInitiative(
  data: InsertInitiative
): Promise<Initiative> {
  const result = await db.insert(initiatives).values(data).returning();
  const init = result[0];
  logStrategyEvent({
    workspaceId: init.workspaceId,
    eventType: "initiative_created",
    entityType: "initiative",
    entityId: init.id,
    userId: init.ownerId,
    source: "manual",
    payload: { title: init.title, status: init.status },
  });
  return init;
}

async function updateInitiative(
  id: string,
  data: Partial<InsertInitiative> & { externalLastSyncedAt?: Date; progressPercentage?: string }
): Promise<Initiative | undefined> {
  const oldInit = data.status ? await getInitiative(id) : undefined;
  const result = await db
    .update(initiatives)
    .set({ ...data, updatedAt: new Date() } as any)
    .where(eq(initiatives.id, id))
    .returning();
  const init = result[0];
  if (init && data.status && oldInit && data.status !== oldInit.status) {
    const eventType = data.status === "blocked" ? "initiative_blocked" as const
      : data.status === "completed" ? "initiative_completed" as const
      : data.status === "cancelled" ? "initiative_cancelled" as const
      : data.status === "in_progress" && oldInit.status === "blocked" ? "initiative_unblocked" as const
      : null;
    if (eventType) {
      logStrategyEvent({
        workspaceId: init.workspaceId,
        eventType,
        entityType: "initiative",
        entityId: init.id,
        userId: init.ownerId,
        source: "manual",
        payload: { title: init.title, oldStatus: oldInit.status, newStatus: data.status },
      });
    }
  }
  return init;
}

async function deleteInitiative(id: string): Promise<void> {
  await db.delete(initiatives).where(eq(initiatives.id, id));
}

// Get all KRs in a workspace with objective title context
export async function getWorkspaceKeyResultsWithContext(
  workspaceId: string,
  opts?: { teamId?: string }
): Promise<Array<KeyResult & { objectiveTitle: string; objectiveId: string; planId: string; planName: string }>> {
  const wsPlans = await getWorkspacePlans(workspaceId, opts?.teamId ? { teamId: opts.teamId } : undefined);
  const results: Array<KeyResult & { objectiveTitle: string; objectiveId: string; planId: string; planName: string }> = [];

  for (const plan of wsPlans) {
    const objs = await getPlanObjectives(plan.id);
    for (const obj of objs) {
      const krs = await getObjectiveKeyResults(obj.id);
      for (const kr of krs) {
        results.push({
          ...kr,
          objectiveTitle: obj.title,
          objectiveId: obj.id,
          planId: plan.id,
          planName: plan.name,
        });
      }
    }
  }

  return results;
}

/**
 * Get workspace KRs with last check-in date, for dashboard attention strip.
 * Returns all KRs enriched with `lastCheckinAt` (or null if no check-ins).
 */
export async function getWorkspaceKeyResultsForDashboard(
  workspaceId: string
): Promise<Array<KeyResult & { objectiveTitle: string; planId: string; planName: string; lastCheckinAt: Date | null }>> {
  const krsWithContext = await getWorkspaceKeyResultsWithContext(workspaceId);

  if (krsWithContext.length === 0) return [];

  // Fetch the latest check-in date per KR in a single query
  const krIds = krsWithContext.map((k) => k.id);
  const latestCheckins = await db
    .select({
      keyResultId: krCheckins.keyResultId,
      lastCheckinAt: sql<Date>`max(${krCheckins.createdAt})`.as("last_checkin_at"),
    })
    .from(krCheckins)
    .where(inArray(krCheckins.keyResultId, krIds))
    .groupBy(krCheckins.keyResultId);

  const checkinMap = new Map(latestCheckins.map((r) => [r.keyResultId, r.lastCheckinAt]));

  return krsWithContext.map((kr) => ({
    ...kr,
    lastCheckinAt: checkinMap.get(kr.id) ?? null,
  }));
}

// Get roadmap data: KR swim lanes with linked initiatives + objective context
type RoadmapInitiative = Initiative & {
  krLinkId: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  assignees: { userId: string; fullName: string; avatarUrl: string | null }[];
};

export async function getWorkspaceRoadmapData(
  workspaceId: string,
  opts?: { teamId?: string }
): Promise<{
  swimLanes: Array<{
    keyResult: KeyResult;
    objectiveTitle: string;
    objectiveId: string;
    planId: string;
    planName: string;
    initiatives: RoadmapInitiative[];
  }>;
  undatedInitiatives: Initiative[];
  unlinkedInitiatives: Initiative[];
  dependencies: Array<{
    id: string;
    workspaceId: string;
    fromInitiativeId: string;
    toInitiativeId: string;
    createdAt: Date | null;
  }>;
  topLevelPlans: Array<{
    id: string;
    name: string;
    timePeriodEnd: string;
  }>;
}> {
  // Fire workspace-level queries that are independent of the plan→objective→KR
  // chain immediately; we await them later. This shaves ~2 sequential round-
  // trips off the critical path — meaningful when the dev DB is on Neon WAN
  // (~300-400ms RTT per query). In production (Railway internal network) the
  // saving is small but the parallelism is still strictly better.
  const allInitiativesPromise = getWorkspaceInitiatives(
    workspaceId,
    opts?.teamId ? { teamId: opts.teamId } : undefined
  );
  const dependenciesPromise = getWorkspaceInitiativeDependencies(workspaceId);

  const wsPlans = await getWorkspacePlans(workspaceId, opts?.teamId ? { teamId: opts.teamId } : undefined);
  const topLevelPlans = wsPlans
    .filter((p) => p.parentPlanId === null)
    .map((p) => ({
      id: p.id,
      name: p.name,
      timePeriodEnd: p.timePeriodEnd,
    }));
  const swimLanes: Array<{
    keyResult: KeyResult;
    objectiveTitle: string;
    objectiveId: string;
    planId: string;
    planName: string;
    initiatives: RoadmapInitiative[];
  }> = [];

  // Track which initiative IDs are assigned to swim lanes
  const assignedInitiativeIds = new Set<string>();

  // Batched fetch — replaces a triple-nested N+1 (one query per plan, per
  // objective, per KR) with bounded `inArray` queries. Total round-trips
  // here are now constant at 4 instead of O(plans × objectives × KRs).
  // For a dev workspace's 25 KRs this dropped the route from ~13s to <1s.
  const planIds = wsPlans.map((p) => p.id);

  const allObjectives =
    planIds.length > 0
      ? await db
          .select()
          .from(objectives)
          .where(inArray(objectives.planId, planIds))
          .orderBy(objectives.orderIndex)
      : [];
  const objectivesByPlan = new Map<string, typeof allObjectives>();
  for (const obj of allObjectives) {
    const arr = objectivesByPlan.get(obj.planId) ?? [];
    arr.push(obj);
    objectivesByPlan.set(obj.planId, arr);
  }

  const objectiveIds = allObjectives.map((o) => o.id);
  const allKRs =
    objectiveIds.length > 0
      ? await db
          .select()
          .from(keyResults)
          .where(inArray(keyResults.objectiveId, objectiveIds))
          .orderBy(keyResults.orderIndex)
      : [];
  const krsByObjective = new Map<string, typeof allKRs>();
  for (const kr of allKRs) {
    const arr = krsByObjective.get(kr.objectiveId) ?? [];
    arr.push(kr);
    krsByObjective.set(kr.objectiveId, arr);
  }

  const krIds = allKRs.map((kr) => kr.id);
  const allLinks =
    krIds.length > 0
      ? await db
          .select()
          .from(initiativeKrLinks)
          .where(inArray(initiativeKrLinks.keyResultId, krIds))
      : [];
  const linkIds = new Map(allLinks.map(link => [link.keyResultId + "/" + link.initiativeId, link.id]));
  const initiativeIdsByKR = new Map<string, string[]>();
  for (const link of allLinks) {
    const arr = initiativeIdsByKR.get(link.keyResultId) ?? [];
    arr.push(link.initiativeId);
    initiativeIdsByKR.set(link.keyResultId, arr);
  }

  const linkedInitiativeIds = Array.from(new Set(allLinks.map((l) => l.initiativeId)));
  const allLinkedInitiatives =
    linkedInitiativeIds.length > 0
      ? await db
          .select({
            id: initiatives.id,
            workspaceId: initiatives.workspaceId,
            teamId: initiatives.teamId,
            title: initiatives.title,
            description: initiatives.description,
            ownerId: initiatives.ownerId,
            status: initiatives.status,
            startDate: initiatives.startDate,
            endDate: initiatives.endDate,
            progressPercentage: initiatives.progressPercentage,
            weight: initiatives.weight,
            blockerReason: initiatives.blockerReason,
            externalLink: initiatives.externalLink,
            externalIntegrationType: initiatives.externalIntegrationType,
            externalIntegrationId: initiatives.externalIntegrationId,
            externalLastSyncedAt: initiatives.externalLastSyncedAt,
            createdAt: initiatives.createdAt,
            updatedAt: initiatives.updatedAt,
            ownerName: users.fullName,
            ownerAvatarUrl: users.avatarUrl,
          })
          .from(initiatives)
          .leftJoin(users, eq(initiatives.ownerId, users.id))
          .where(
            and(
              eq(initiatives.workspaceId, workspaceId),
              inArray(initiatives.id, linkedInitiativeIds)
            )
          )
          .orderBy(desc(initiatives.createdAt))
      : [];
  const initiativeById = new Map(allLinkedInitiatives.map((i) => [i.id, i]));

  // Walk plan → objective → KR in their existing order and assemble swim lanes.
  // Each KR's initiatives are sorted by createdAt DESC to match the original
  // ORDER BY semantics (the per-KR query was previously sorted DB-side).
  for (const plan of wsPlans) {
    const planObjs = objectivesByPlan.get(plan.id) ?? [];
    for (const obj of planObjs) {
      const objKRs = krsByObjective.get(obj.id) ?? [];
      for (const kr of objKRs) {
        const krInitIds = initiativeIdsByKR.get(kr.id);
        if (!krInitIds || krInitIds.length === 0) continue;

        const linkedInitiatives = krInitIds
          .map((id) => initiativeById.get(id))
          .filter((x): x is NonNullable<typeof x> => x !== undefined)
          .sort((a, b) => {
            const aTime = a.createdAt?.getTime() ?? 0;
            const bTime = b.createdAt?.getTime() ?? 0;
            return bTime - aTime;
          });

        for (const init of linkedInitiatives) {
          assignedInitiativeIds.add(init.id);
        }

        if (linkedInitiatives.length > 0) {
          swimLanes.push({
            keyResult: kr,
            objectiveTitle: obj.title,
            objectiveId: obj.id,
            planId: plan.id,
            planName: plan.name,
            // Hydrated with real assignees below via a single batched query.
            initiatives: linkedInitiatives.map((i) => ({ ...i, krLinkId: linkIds.get(kr.id + "/" + i.id)!, assignees: [] })),
          });
        }
      }
    }
  }

  // Batched N+1-safe assignee hydration for all swim-lane initiatives.
  // Fire the assignee query in parallel with awaiting the workspace-level
  // promises started at the top of the function — they're all independent.
  const swimLaneInitIds = swimLanes.flatMap((l) => l.initiatives.map((i) => i.id));
  const assigneeRowsPromise =
    swimLaneInitIds.length > 0
      ? db
          .select({
            initiativeId: initiativeAssignees.initiativeId,
            userId: users.id,
            fullName: users.fullName,
            avatarUrl: users.avatarUrl,
          })
          .from(initiativeAssignees)
          .innerJoin(users, eq(initiativeAssignees.userId, users.id))
          .where(inArray(initiativeAssignees.initiativeId, swimLaneInitIds))
      : Promise.resolve(
          [] as {
            initiativeId: string;
            userId: string;
            fullName: string;
            avatarUrl: string | null;
          }[]
        );

  const [assigneeRows, allInitiatives, dependencies] = await Promise.all([
    assigneeRowsPromise,
    allInitiativesPromise,
    dependenciesPromise,
  ]);

  if (assigneeRows.length > 0) {
    const byInitiative = new Map<
      string,
      { userId: string; fullName: string; avatarUrl: string | null }[]
    >();
    for (const row of assigneeRows) {
      const bucket = byInitiative.get(row.initiativeId) ?? [];
      bucket.push({
        userId: row.userId,
        fullName: row.fullName,
        avatarUrl: row.avatarUrl,
      });
      byInitiative.set(row.initiativeId, bucket);
    }

    for (const lane of swimLanes) {
      lane.initiatives = lane.initiatives.map((i) => ({
        ...i,
        assignees: byInitiative.get(i.id) ?? [],
      }));
    }
  }

  const undatedInitiatives = allInitiatives.filter(
    (init) => (!init.startDate || !init.endDate) && !assignedInitiativeIds.has(init.id)
  );

  const unlinkedInitiatives = allInitiatives.filter(i => !i.keyResultIds.length && i.startDate && i.endDate);
  return { swimLanes, undatedInitiatives, unlinkedInitiatives, dependencies, topLevelPlans };
}

export async function linkInitiativeToKR(
  initiativeId: string,
  keyResultId: string
): Promise<void> {
  await db.insert(initiativeKrLinks).values({ initiativeId, keyResultId });
}

export async function unlinkInitiativeFromKR(
  initiativeId: string,
  keyResultId: string
): Promise<void> {
  await db
    .delete(initiativeKrLinks)
    .where(
      and(
        eq(initiativeKrLinks.initiativeId, initiativeId),
        eq(initiativeKrLinks.keyResultId, keyResultId)
      )
    );
}

// ============================================================================
// NOTIFICATION OPERATIONS
// ============================================================================

export async function getUserNotifications(
  userId: string,
  options: { unreadOnly?: boolean; limit?: number; offset?: number } = {}
): Promise<Notification[]> {
  const { unreadOnly = false, limit = 50, offset = 0 } = options;

  let query = db
    .select()
    .from(notifications)
    .where(
      unreadOnly
        ? and(eq(notifications.userId, userId), eq(notifications.isRead, false))
        : eq(notifications.userId, userId)
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .offset(offset);

  return query;
}

export async function createNotification(
  data: InsertNotification
): Promise<Notification> {
  const result = await db.insert(notifications).values(data).returning();
  return result[0];
}

export async function markNotificationRead(
  id: string,
  userId: string
): Promise<void> {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
}

export async function markAllNotificationsRead(
  userId: string,
  workspaceId?: string
): Promise<void> {
  if (workspaceId) {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.workspaceId, workspaceId)
        )
      );
  } else {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, userId));
  }
}

// ============================================================================
// NOTIFICATION PREFERENCES OPERATIONS
// ============================================================================

export async function getNotificationPreferences(userId: string) {
  const prefs = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId));

  // Return default preferences object with all notification types
  const defaultPrefs = {
    emailEnabled: true,
    pushEnabled: true,
    inAppEnabled: true,
    digestFrequency: "realtime" as const,
    checkinReminders: true,
    atRiskAlerts: true,
    teamUpdates: true,
    mentionAlerts: true,
  };

  // Apply any existing preferences
  for (const pref of prefs) {
    if (pref.notificationType === "checkin_reminder") {
      defaultPrefs.checkinReminders = pref.inAppEnabled ?? true;
    }
    if (pref.notificationType === "kr_at_risk") {
      defaultPrefs.atRiskAlerts = pref.inAppEnabled ?? true;
    }
    if (pref.notificationType === "comment") {
      defaultPrefs.teamUpdates = pref.inAppEnabled ?? true;
    }
    if (pref.notificationType === "mention") {
      defaultPrefs.mentionAlerts = pref.inAppEnabled ?? true;
    }
  }

  return defaultPrefs;
}

export async function updateNotificationPreferences(
  userId: string,
  updates: {
    emailEnabled?: boolean;
    pushEnabled?: boolean;
    inAppEnabled?: boolean;
    digestFrequency?: string;
    checkinReminders?: boolean;
    atRiskAlerts?: boolean;
    teamUpdates?: boolean;
    mentionAlerts?: boolean;
  }
) {
  // Map preference updates to notification types
  const prefMappings: { type: string; field: keyof typeof updates }[] = [
    { type: "checkin_reminder", field: "checkinReminders" },
    { type: "kr_at_risk", field: "atRiskAlerts" },
    { type: "comment", field: "teamUpdates" },
    { type: "mention", field: "mentionAlerts" },
  ];

  for (const mapping of prefMappings) {
    if (updates[mapping.field] !== undefined) {
      // Upsert the preference
      await db
        .insert(notificationPreferences)
        .values({
          userId,
          notificationType: mapping.type as any,
          inAppEnabled: updates[mapping.field] as boolean,
          emailEnabled: updates.emailEnabled ?? true,
          frequency: updates.digestFrequency || "realtime",
        })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.userId,
            notificationPreferences.notificationType,
          ],
          set: {
            inAppEnabled: updates[mapping.field] as boolean,
            emailEnabled: updates.emailEnabled ?? true,
            frequency: updates.digestFrequency || "realtime",
          },
        });
    }
  }

  return getNotificationPreferences(userId);
}

// ============================================================================
// PULSE AI OPERATIONS
// ============================================================================

export async function getOrCreatePulseConversation(
  workspaceId: string,
  userId: string,
  phase: string = "chat"
) {
  const existing = await findPulseConversation(workspaceId, userId, phase);
  if (existing) return existing;

  // Create new conversation
  const result = await db
    .insert(pulseConversations)
    .values({ workspaceId, userId, phase })
    .returning();
  return result[0];
}

export async function findPulseConversation(workspaceId: string, userId: string, phase: string) {
  const [row] = await db.select().from(pulseConversations)
    .where(and(eq(pulseConversations.workspaceId, workspaceId), eq(pulseConversations.userId, userId), eq(pulseConversations.phase, phase)))
    .orderBy(desc(pulseConversations.updatedAt)).limit(1);
  return row;
}

export async function getPulseMessages(
  conversationId: string,
  options?: { limit?: number; before?: string }
) {
  const { limit = 50, before } = options || {};
  const conditions = [eq(pulseMessages.conversationId, conversationId)];
  if (before) {
    conditions.push(lt(pulseMessages.createdAt, new Date(before)));
  }
  return db
    .select()
    .from(pulseMessages)
    .where(and(...conditions))
    .orderBy(desc(pulseMessages.createdAt))
    .limit(limit + 1);
}

export async function addPulseMessage(data: {
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  modelUsed?: ModelRole;
  metadata?: any;
}) {
  // The kit's no-dash rule at the one point every Pace reply is saved (both
  // chat routes, onboarding, the mock). The bubble strips at render too, so
  // the stream and the stored row read the same. A user's text stays as typed.
  const row =
    data.role === "assistant" ? { ...data, content: stripDashes(data.content) } : data;
  const result = await db.insert(pulseMessages).values(row).returning();
  const message = result[0];

  // Phase 3 — Focus Drift tagging.
  // Fire-and-forget: enqueue the message for background classification by Haiku.
  // The queue does its own tier check, content-length filter, and budget guard,
  // so this stays cheap and never blocks the chat insert.
  if (message && data.role === "user") {
    // Imported here, not at the top: the Pace seam imports the Pace tools, which import this file.
    void import("./edition-pace").then((m) => m.tagMessageForFocusDrift(message.id)).catch((err) =>
      console.error("[focus-drift] enqueue error:", err)
    );
  }

  return message;
}

// ============================================================================
// CONVERSATION MANAGEMENT
// ============================================================================

export async function getUserConversations(workspaceId: string, userId: string) {
  const conversations = await db
    .select({
      id: pulseConversations.id,
      title: pulseConversations.title,
      updatedAt: pulseConversations.updatedAt,
      createdAt: pulseConversations.createdAt,
      // Spelled out: drizzle renders the column as a bare "id" here, which the subquery reads as pulse_messages.id.
      messageCount: sql<number>`(SELECT COUNT(*)::int FROM pulse_messages WHERE pulse_messages.conversation_id = pulse_conversations.id)`.as("message_count"),
    })
    .from(pulseConversations)
    .where(
      and(
        eq(pulseConversations.workspaceId, workspaceId),
        eq(pulseConversations.userId, userId),
        eq(pulseConversations.phase, "chat"),
        isNull(pulseConversations.strategyRoomId)
      )
    )
    .orderBy(desc(pulseConversations.updatedAt));
  return conversations;
}

export async function createNewConversation(
  workspaceId: string,
  userId: string,
  title?: string
) {
  const result = await db
    .insert(pulseConversations)
    .values({ workspaceId, userId, phase: "chat", title: title || null })
    .returning();
  return result[0];
}

export async function deleteConversation(conversationId: string, userId: string) {
  const conv = await db
    .select()
    .from(pulseConversations)
    .where(
      and(
        eq(pulseConversations.id, conversationId),
        eq(pulseConversations.userId, userId)
      )
    )
    .limit(1);
  if (!conv[0]) return null;
  await db.delete(pulseMessages).where(eq(pulseMessages.conversationId, conversationId));
  await db.delete(pulseConversations).where(eq(pulseConversations.id, conversationId));
  return conv[0];
}

export async function getPulseConversation(conversationId: string) {
  const conv = await db
    .select({
      id: pulseConversations.id,
      userId: pulseConversations.userId,
      workspaceId: pulseConversations.workspaceId,
      strategyRoomId: pulseConversations.strategyRoomId,
    })
    .from(pulseConversations)
    .where(eq(pulseConversations.id, conversationId))
    .limit(1);
  return conv[0] ?? null;
}

export async function updateConversationTitle(conversationId: string, title: string) {
  await db
    .update(pulseConversations)
    .set({ title, updatedAt: new Date() })
    .where(eq(pulseConversations.id, conversationId));
}

export async function updateConversationTimestamp(conversationId: string) {
  await db
    .update(pulseConversations)
    .set({ updatedAt: new Date() })
    .where(eq(pulseConversations.id, conversationId));
}

// ============================================================================
// ONBOARDING SIGNAL RUN PERSISTENCE
// ============================================================================

/** Persist a signal run on the conversation's LATEST assistant message metadata (merging,
 *  so onboardingState is preserved). Throws if the conversation has no assistant message. */
export async function saveOnboardingSignalRun(
  conversationId: string,
  run: OnboardingSignalRun
): Promise<void> {
  const [latest] = await db
    .select()
    .from(pulseMessages)
    .where(
      and(
        eq(pulseMessages.conversationId, conversationId),
        eq(pulseMessages.role, "assistant")
      )
    )
    .orderBy(desc(pulseMessages.createdAt))
    .limit(1);
  if (!latest) {
    throw new Error(
      `saveOnboardingSignalRun: no assistant message for conversation ${conversationId}`
    );
  }
  const existing = (latest.metadata ?? {}) as Record<string, unknown>;
  await db
    .update(pulseMessages)
    .set({ metadata: { ...existing, signalRun: run } })
    .where(eq(pulseMessages.id, latest.id));
}

/** Read the persisted run for a conversation. Scans messages newest-first and returns the
 *  first metadata.signalRun found — robust to later messages added during generation. */
export async function getOnboardingSignalRun(
  conversationId: string
): Promise<OnboardingSignalRun | null> {
  const rows = await db
    .select({ metadata: pulseMessages.metadata })
    .from(pulseMessages)
    .where(eq(pulseMessages.conversationId, conversationId))
    .orderBy(desc(pulseMessages.createdAt));
  for (const r of rows) {
    const md = r.metadata as Record<string, unknown> | null;
    if (md && md.signalRun) return md.signalRun as OnboardingSignalRun;
  }
  return null;
}

// ============================================================================
// AI USAGE TRACKING
// ============================================================================

export async function trackAIUsage(data: {
  workspaceId: string;
  userId: string;
  model: ModelRole;
  modelId?: string;
  requestType: string;
  promptTokens: number;
  completionTokens: number;
  iterations?: number;
  toolCalls?: unknown;
  totalDurationMs?: number;
  parentMessageId?: string;
  /** F3: 'background' rows are the nightly ledger and skip the monthly stats upsert (plan P1). */
  budgetBucket?: "chat" | "background";
  parentTaskId?: string;
}): Promise<number> {
  const totalTokens = data.promptTokens + data.completionTokens;
  const multiplier = data.model === "engine" ? 5 : 1;
  const weightedTokens = totalTokens * multiplier;

  // Log the request
  try {
    await db.insert(aiRequestLogs).values({
      workspaceId: data.workspaceId,
      userId: data.userId,
      model: data.model,
      modelId: data.modelId ?? null,
      requestType: data.requestType,
      promptTokens: data.promptTokens,
      completionTokens: data.completionTokens,
      totalTokens,
      weightedTokens,
      iterations: data.iterations ?? null,
      toolCalls: data.toolCalls ?? null,
      totalDurationMs: data.totalDurationMs ?? null,
      parentMessageId: data.parentMessageId ?? null,
      budgetBucket: data.budgetBucket ?? "chat",
      parentTaskId: data.parentTaskId ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("budget_bucket") || message.includes("parent_task_id")) {
      // F3 P2 defensive: same deploy-before-boot race as the branches below,
      // for the bill fence columns. Retry without both so the call is still logged.
      console.warn(
        "[trackAIUsage] budget_bucket/parent_task_id column missing, retrying",
        err,
      );
      await db.insert(aiRequestLogs).values({
        workspaceId: data.workspaceId,
        userId: data.userId,
        model: data.model,
        modelId: data.modelId ?? null,
        requestType: data.requestType,
        promptTokens: data.promptTokens,
        completionTokens: data.completionTokens,
        totalTokens,
        weightedTokens,
        iterations: data.iterations ?? null,
        toolCalls: data.toolCalls ?? null,
        totalDurationMs: data.totalDurationMs ?? null,
        parentMessageId: data.parentMessageId ?? null,
      });
    } else if (message.includes("parent_message_id")) {
      // codex F5 defensive: if parent_message_id column doesn't exist on prod
      // (deploy-before-migration race), retry the insert without the new field.
      console.warn(
        "[trackAIUsage] parent_message_id column missing, retrying",
        err,
      );
      // Retry with an explicit values object that does NOT include parentMessageId,
      // so the column-missing error cannot recur on the retry path.
      await db.insert(aiRequestLogs).values({
        workspaceId: data.workspaceId,
        userId: data.userId,
        model: data.model,
        modelId: data.modelId ?? null,
        requestType: data.requestType,
        promptTokens: data.promptTokens,
        completionTokens: data.completionTokens,
        totalTokens,
        weightedTokens,
        iterations: data.iterations ?? null,
        toolCalls: data.toolCalls ?? null,
        totalDurationMs: data.totalDurationMs ?? null,
      });
      // Fall through to the monthly usage update below.
      // (Don't return early — the usage tables still need updating.)
    } else if (message.includes("total_duration_ms")) {
      // codex X12 defensive: if total_duration_ms column doesn't exist on prod
      // (deploy-before-migration race), retry the insert without the new field.
      // This is the BELT to the deploy-ordering SUSPENDERS in Task 0.
      // (Narrowed from the original `includes("column")` catch — ch.2 T7 code
      // review flagged the bare "column" wildcard as a trap for future schema
      // additions. The parent_message_id branch above is the matching pattern.)
      console.warn(
        "[trackAIUsage] total_duration_ms column missing, falling back",
        err,
      );
      await db.insert(aiRequestLogs).values({
        workspaceId: data.workspaceId,
        userId: data.userId,
        model: data.model,
        modelId: data.modelId ?? null,
        requestType: data.requestType,
        promptTokens: data.promptTokens,
        completionTokens: data.completionTokens,
        totalTokens,
        weightedTokens,
        iterations: data.iterations ?? null,
        toolCalls: data.toolCalls ?? null,
      });
    } else if (message.includes("model_id")) {
      // Pivot T5 defensive: same deploy-before-migration race as parent_message_id
      // above, for the new model_id column. Retry without it.
      console.warn(
        "[trackAIUsage] model_id column missing, retrying",
        err,
      );
      await db.insert(aiRequestLogs).values({
        workspaceId: data.workspaceId,
        userId: data.userId,
        model: data.model,
        requestType: data.requestType,
        promptTokens: data.promptTokens,
        completionTokens: data.completionTokens,
        totalTokens,
        weightedTokens,
        iterations: data.iterations ?? null,
        toolCalls: data.toolCalls ?? null,
        totalDurationMs: data.totalDurationMs ?? null,
        parentMessageId: data.parentMessageId ?? null,
      });
    } else {
      throw err;
    }
  }

  // P1: background spend never touches the monthly usage display.
  if (data.budgetBucket === "background") return weightedTokens;

  // Update monthly usage
  const monthKey = utcMonthKey();

  const existing = await db
    .select()
    .from(workspaceAiUsage)
    .where(
      and(
        eq(workspaceAiUsage.workspaceId, data.workspaceId),
        eq(workspaceAiUsage.month, monthKey)
      )
    )
    .limit(1);

  if (existing[0]) {
    const updates: any = {
      totalWeightedTokens: sql`${workspaceAiUsage.totalWeightedTokens} + ${weightedTokens}`,
      updatedAt: new Date(),
    };
    // haikuTokensUsed/sonnetTokensUsed keep their legacy column names but now
    // bucket by role ("interface"/"engine") rather than vendor model - same
    // "basic vs advanced" split, provider-neutral going forward.
    if (data.model === "interface") {
      updates.haikuTokensUsed = sql`${workspaceAiUsage.haikuTokensUsed} + ${totalTokens}`;
    } else {
      updates.sonnetTokensUsed = sql`${workspaceAiUsage.sonnetTokensUsed} + ${totalTokens}`;
    }
    await db
      .update(workspaceAiUsage)
      .set(updates)
      .where(eq(workspaceAiUsage.id, existing[0].id));
  } else {
    await db.insert(workspaceAiUsage).values({
      workspaceId: data.workspaceId,
      month: monthKey,
      haikuTokensUsed: data.model === "interface" ? totalTokens : 0,
      sonnetTokensUsed: data.model === "engine" ? totalTokens : 0,
      totalWeightedTokens: weightedTokens,
    });
  }
  return weightedTokens;
}

export async function getWorkspaceAIUsage(workspaceId: string) {
  const monthKey = utcMonthKey();

  const result = await db
    .select()
    .from(workspaceAiUsage)
    .where(
      and(
        eq(workspaceAiUsage.workspaceId, workspaceId),
        eq(workspaceAiUsage.month, monthKey)
      )
    )
    .limit(1);

  return (
    result[0] || {
      haikuTokensUsed: 0,
      sonnetTokensUsed: 0,
      totalWeightedTokens: 0,
      quotaLimit: 100000,
    }
  );
}

// ============================================================================
// BILLING HELPERS
// ============================================================================

export async function getWorkspaceBillingState(workspaceId: string) {
  const [workspace] = await db
    .select({
      id: workspaces.id,
      subscriptionTier: workspaces.subscriptionTier,
      monthlyTokenBudget: workspaces.monthlyTokenBudget,
      monthlyTokensUsed: workspaces.monthlyTokensUsed,
      monthlyOverageTokens: workspaces.monthlyOverageTokens,
      overageCapMultiplier: workspaces.overageCapMultiplier,
      tokenBudgetResetAt: workspaces.tokenBudgetResetAt,
      trialEndsAt: workspaces.trialEndsAt,
      trialConverted: workspaces.trialConverted,
      stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
      stripeCustomerId: workspaces.stripeCustomerId,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  return workspace || null;
}

export async function updateWorkspaceTokenUsage(
  workspaceId: string,
  updates: {
    monthlyTokensUsed?: number;
    monthlyOverageTokens?: number;
  }
) {
  await db
    .update(workspaces)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(workspaces.id, workspaceId));
}

export async function getWorkspaceUsageHistory(workspaceId: string, months: number = 12) {
  const results = await db
    .select()
    .from(workspaceAiUsage)
    .where(eq(workspaceAiUsage.workspaceId, workspaceId))
    .orderBy(workspaceAiUsage.month)
    .limit(months);

  return results;
}

export async function getPerUserUsage(workspaceId: string) {
  const monthStart = startOfUtcMonth();

  const results = await db
    .select({
      userId: aiRequestLogs.userId,
      userName: users.fullName,
      userEmail: users.email,
      totalRequests: sql<number>`count(*)::int`,
      totalWeightedTokens: sql<number>`coalesce(sum(${aiRequestLogs.weightedTokens}), 0)::int`,
      // Legacy-tolerant: pre-Pivot-T5 rows are still 'claude-haiku'/'claude-sonnet',
      // new rows are 'interface'/'engine' - count both so historical usage doesn't
      // silently disappear from the stats.
      haikuRequests: sql<number>`count(*) filter (where ${aiRequestLogs.model} in ('claude-haiku', 'interface'))::int`,
      sonnetRequests: sql<number>`count(*) filter (where ${aiRequestLogs.model} in ('claude-sonnet', 'engine'))::int`,
    })
    .from(aiRequestLogs)
    .innerJoin(users, eq(aiRequestLogs.userId, users.id))
    .where(
      and(
        eq(aiRequestLogs.workspaceId, workspaceId),
        sql`${aiRequestLogs.createdAt} >= ${monthStart}`
      )
    )
    .groupBy(aiRequestLogs.userId, users.fullName, users.email)
    .orderBy(sql`sum(${aiRequestLogs.weightedTokens}) desc`);

  return results;
}

// ============================================================================
// AUDIT LOG OPERATIONS
// ============================================================================

export async function createAuditLog(data: {
  workspaceId?: string;
  userId?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: any;
  ipAddress?: string;
  /** F5 R9: who acted; null reads as 'user' (strategy-commits.ts). */
  actorKind?: "user" | "pace";
}): Promise<void> {
  await db.insert(auditLogs).values(data);
}

// ============================================================================
// BETA FEEDBACK OPERATIONS
// ============================================================================

export async function createBetaFeedback(data: {
  workspaceId: string;
  userId: string;
  rating?: number;
  feedbackText: string;
  allowFollowup?: boolean;
}) {
  const result = await db.insert(betaFeedback).values(data).returning();
  return result[0];
}

export async function getWorkspaceFeedback(workspaceId: string) {
  return db
    .select()
    .from(betaFeedback)
    .where(eq(betaFeedback.workspaceId, workspaceId))
    .orderBy(desc(betaFeedback.createdAt));
}

// ============================================================================
// DASHBOARD QUERIES
// ============================================================================

export async function getWorkspaceDashboardData(workspaceId: string) {
  // Get at-risk KRs
  const atRiskKRs = await db
    .select()
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        sql`${keyResults.status} IN ('at_risk', 'behind')`
      )
    );

  // Get blocked initiatives with teamId via initiative -> KR link -> KR -> objective -> plan
  const blockedInitiativesRaw = await db
    .select({
      initiative: initiatives,
      planId: plans.id,
      teamId: plans.teamId,
    })
    .from(initiatives)
    .leftJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
    .leftJoin(keyResults, eq(initiativeKrLinks.keyResultId, keyResults.id))
    .leftJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .leftJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        eq(initiatives.status, "blocked")
      )
    );

  // Deduplicate by initiative ID (an initiative can link to multiple KRs)
  const seenInitiativeIds = new Set<string>();
  const blockedInitiatives = blockedInitiativesRaw
    .filter((r) => {
      if (seenInitiativeIds.has(r.initiative.id)) return false;
      seenInitiativeIds.add(r.initiative.id);
      return true;
    })
    .map((r) => ({
      ...r.initiative,
      planId: r.planId,
      teamId: r.teamId,
    }));

  // Get latest velocity snapshot
  const latestVelocity = await db
    .select()
    .from(velocitySnapshots)
    .where(eq(velocitySnapshots.workspaceId, workspaceId))
    .orderBy(desc(velocitySnapshots.weekStartDate))
    .limit(1);

  // Get recent insights
  const recentInsights = await db
    .select()
    .from(pulseInsights)
    .where(
      and(
        eq(pulseInsights.workspaceId, workspaceId),
        eq(pulseInsights.isDismissed, false)
      )
    )
    .orderBy(desc(pulseInsights.createdAt))
    .limit(5);

  // Batch-load counts for dashboard stats (avoid N+1 queries)
  const allPlans = await getWorkspacePlans(workspaceId);
  const activePlans = allPlans.filter(p => p.status === 'active');

  const planIds = allPlans.map(p => p.id);

  // Single batch query: all objectives + KRs for this workspace via JOINs
  let totalObjectives = 0;
  let completedObjectives = 0;
  let totalKeyResults = 0;
  let onTrackKeyResults = 0;

  if (planIds.length > 0) {
    const allObjsAndKRs = await db
      .select({
        objectiveId: objectives.id,
        krId: keyResults.id,
        krStatus: keyResults.status,
      })
      .from(objectives)
      .leftJoin(keyResults, eq(keyResults.objectiveId, objectives.id))
      .where(inArray(objectives.planId, planIds));

    // Group by objective
    const objMap = new Map<string, { total: number; achieved: number }>();
    for (const row of allObjsAndKRs) {
      if (!objMap.has(row.objectiveId)) {
        objMap.set(row.objectiveId, { total: 0, achieved: 0 });
      }
      if (row.krId) {
        totalKeyResults++;
        const entry = objMap.get(row.objectiveId)!;
        entry.total++;
        if (row.krStatus === 'achieved') entry.achieved++;
        if (row.krStatus === 'on_track' || row.krStatus === 'achieved') onTrackKeyResults++;
      }
    }

    totalObjectives = objMap.size;
    objMap.forEach((entry) => {
      if (entry.total > 0 && entry.achieved === entry.total) {
        completedObjectives++;
      }
    });
  }

  const allInitiatives = await getWorkspaceInitiatives(workspaceId);
  const completedInitiatives = allInitiatives.filter(i => i.status === 'completed').length;

  return {
    atRiskKRs: atRiskKRs.map((r) => ({
      ...r.key_results,
      planId: r.plans.id,
      teamId: r.plans.teamId,
    })),
    blockedInitiatives,
    velocity: latestVelocity[0] || null,
    insights: recentInsights,
    stats: {
      totalPlans: allPlans.length,
      activePlans: activePlans.length,
      totalObjectives,
      completedObjectives,
      totalKeyResults,
      onTrackKeyResults,
      totalInitiatives: allInitiatives.length,
      completedInitiatives,
      activeBlockers: blockedInitiatives.length,
    },
  };
}

// ============================================================================
// TEAM DASHBOARD BREAKDOWN
// ============================================================================

export interface StalledKR {
  id: string;
  title: string;
  ownerName: string | null;
  lastCheckinDate: string | null;
  daysSinceCheckin: number;
  status: string;
}

export interface TeamBreakdownItem {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
  velocityScore: number;
  velocityChangePercent: number;
  velocityTrend: "up" | "down" | "flat";
  totalKRs: number;
  achievedKRs: number;
  onTrackKRs: number;
  atRiskKRs: number;
  behindKRs: number;
  totalInitiatives: number;
  completedInitiatives: number;
  blockedInitiatives: number;
  checkinCompliancePercent: number;
  stalledKRs: StalledKR[];
}

export interface AccelerationPathway {
  id: string;
  type: "stalled_krs" | "blocked_initiatives" | "low_checkin_compliance";
  title: string;
  description: string;
  impact: "high" | "medium" | "low";
  estimatedPoints: number;
  teamId: string | null;
  teamName: string | null;
  relatedEntities: Array<{ id: string; title: string; type: string }>;
}

export interface TeamDashboardBreakdown {
  teams: TeamBreakdownItem[];
  timeToImpact: {
    checkinCompliancePercent: number;
    avgInitiativeCycleTimeDays: number | null;
  };
  pathways: AccelerationPathway[];
}

export async function getTeamDashboardBreakdown(
  workspaceId: string,
  filterTeamId?: string
): Promise<TeamDashboardBreakdown> {
  const allTeams = await getWorkspaceTeams(workspaceId);
  const teamsToProcess = filterTeamId
    ? allTeams.filter((t) => t.id === filterTeamId)
    : allTeams;

  const now = new Date();
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  // Week boundaries for velocity
  const dayOfWeek = now.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() + mondayOffset);
  weekStart.setHours(0, 0, 0, 0);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);
  weekEnd.setHours(23, 59, 59, 999);

  // =========================================================================
  // BATCH QUERIES — load all data upfront instead of N+1 per-KR loops
  // =========================================================================

  // 1. All plans + objectives + KRs for this workspace in one query
  const allKRData = await db
    .select({
      teamId: plans.teamId,
      planId: plans.id,
      objectiveId: objectives.id,
      krId: keyResults.id,
      krTitle: keyResults.title,
      krStatus: keyResults.status,
      krOwnerId: keyResults.ownerId,
      krBaseline: keyResults.baseline,
      krTarget: keyResults.target,
      krCurrentValue: keyResults.currentValue,
    })
    .from(plans)
    .innerJoin(objectives, eq(objectives.planId, plans.id))
    .innerJoin(keyResults, eq(keyResults.objectiveId, objectives.id))
    .where(eq(plans.workspaceId, workspaceId));

  // Collect all KR IDs and owner IDs for batch lookups
  const allKRIds = allKRData.map((r) => r.krId);
  const allOwnerIds = Array.from(new Set(allKRData.map((r) => r.krOwnerId).filter(Boolean))) as string[];

  // 2. Batch: latest check-in per KR (for stalled detection)
  const latestCheckinsByKR = new Map<string, Date>();
  if (allKRIds.length > 0) {
    const latestCheckins = await db
      .select({
        keyResultId: krCheckins.keyResultId,
        latestDate: sql<string>`max(${krCheckins.createdAt})`.as("latest_date"),
      })
      .from(krCheckins)
      .where(inArray(krCheckins.keyResultId, allKRIds))
      .groupBy(krCheckins.keyResultId);

    for (const row of latestCheckins) {
      latestCheckinsByKR.set(row.keyResultId, new Date(row.latestDate));
    }
  }

  // 3. Batch: KRs with recent check-ins (last 14 days)
  const krsWithRecentCheckin = new Set<string>();
  if (allKRIds.length > 0) {
    const recentCheckinKRs = await db
      .select({ keyResultId: krCheckins.keyResultId })
      .from(krCheckins)
      .where(
        and(
          inArray(krCheckins.keyResultId, allKRIds),
          gte(krCheckins.createdAt, fourteenDaysAgo)
        )
      )
      .groupBy(krCheckins.keyResultId);

    for (const row of recentCheckinKRs) {
      krsWithRecentCheckin.add(row.keyResultId);
    }
  }

  // 4. Batch: this week's check-ins for velocity delta
  const weekCheckinsByKR = new Map<string, { previousValue: string | null; newValue: string; isFirst: boolean; isLast: boolean }[]>();
  if (allKRIds.length > 0) {
    const weekCheckins = await db
      .select({
        keyResultId: krCheckins.keyResultId,
        previousValue: krCheckins.previousValue,
        newValue: krCheckins.newValue,
        createdAt: krCheckins.createdAt,
      })
      .from(krCheckins)
      .where(
        and(
          inArray(krCheckins.keyResultId, allKRIds),
          gte(krCheckins.createdAt, weekStart),
          lte(krCheckins.createdAt, weekEnd)
        )
      )
      .orderBy(krCheckins.createdAt);

    for (const row of weekCheckins) {
      if (!weekCheckinsByKR.has(row.keyResultId)) {
        weekCheckinsByKR.set(row.keyResultId, []);
      }
      weekCheckinsByKR.get(row.keyResultId)!.push({
        previousValue: row.previousValue,
        newValue: row.newValue,
        isFirst: false,
        isLast: false,
      });
    }
  }

  // 5. Batch: owner names
  const ownerNames = new Map<string, string>();
  if (allOwnerIds.length > 0) {
    const ownerRows = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(inArray(users.id, allOwnerIds));
    for (const row of ownerRows) {
      if (row.fullName) ownerNames.set(row.id, row.fullName);
    }
  }

  // 6. Batch: all initiatives linked through plan→obj→KR chain
  const allInitiativeRows = await db
    .select({
      teamId: plans.teamId,
      initiativeId: initiatives.id,
      initiativeTitle: initiatives.title,
      initiativeStatus: initiatives.status,
      initiativeCreatedAt: initiatives.createdAt,
      initiativeUpdatedAt: initiatives.updatedAt,
    })
    .from(initiatives)
    .innerJoin(initiativeKrLinks, eq(initiatives.id, initiativeKrLinks.initiativeId))
    .innerJoin(keyResults, eq(initiativeKrLinks.keyResultId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId));

  // =========================================================================
  // PROCESS per-team using in-memory data
  // =========================================================================

  // Group KR data by teamId
  const krsByTeam = new Map<string, typeof allKRData>();
  for (const row of allKRData) {
    const tid = row.teamId ?? "__no_team__";
    if (!krsByTeam.has(tid)) krsByTeam.set(tid, []);
    krsByTeam.get(tid)!.push(row);
  }

  // Group initiatives by teamId
  const initsByTeam = new Map<string, Map<string, typeof allInitiativeRows[0]>>();
  for (const row of allInitiativeRows) {
    const tid = row.teamId ?? "__no_team__";
    if (!initsByTeam.has(tid)) initsByTeam.set(tid, new Map());
    initsByTeam.get(tid)!.set(row.initiativeId, row);
  }

  const teamResults: TeamBreakdownItem[] = [];
  const allPathways: AccelerationPathway[] = [];
  let totalKRsAcrossTeams = 0;
  let krsWithCheckinAcrossTeams = 0;
  let totalCycleTimeDays = 0;
  let completedInitiativeCount = 0;

  for (const team of teamsToProcess) {
    const teamKRs = krsByTeam.get(team.id) ?? [];

    let totalKRs = 0;
    let achievedKRs = 0;
    let onTrackKRs = 0;
    let atRiskKRs = 0;
    let behindKRs = 0;
    let krsWithCheckin = 0;
    const stalledKRs: StalledKR[] = [];
    let teamKRProgressDelta = 0;
    let teamKRCount = 0;

    for (const kr of teamKRs) {
      totalKRs++;

      if (kr.krStatus === "achieved") achievedKRs++;
      else if (kr.krStatus === "on_track") onTrackKRs++;
      else if (kr.krStatus === "at_risk") atRiskKRs++;
      else if (kr.krStatus === "behind") behindKRs++;

      // Recent check-in?
      if (krsWithRecentCheckin.has(kr.krId)) {
        krsWithCheckin++;
      }

      // Stalled KR detection
      if (kr.krStatus !== "achieved" && kr.krStatus !== "not_started") {
        const lastDate = latestCheckinsByKR.get(kr.krId) ?? null;
        const daysSince = lastDate
          ? Math.floor((now.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24))
          : 999;

        if (daysSince >= 14 || !lastDate) {
          stalledKRs.push({
            id: kr.krId,
            title: kr.krTitle,
            ownerName: kr.krOwnerId ? ownerNames.get(kr.krOwnerId) ?? null : null,
            lastCheckinDate: lastDate ? lastDate.toISOString() : null,
            daysSinceCheckin: daysSince === 999 ? -1 : daysSince,
            status: kr.krStatus ?? "not_started",
          });
        }
      }

      // KR progress delta for this week
      const wc = weekCheckinsByKR.get(kr.krId);
      if (wc && wc.length > 0) {
        const baseline = Number(kr.krBaseline) || 0;
        const target = Number(kr.krTarget) || 100;
        const range = target - baseline || 1;
        const firstVal = Number(wc[0].previousValue ?? kr.krCurrentValue) || 0;
        const lastVal = Number(wc[wc.length - 1].newValue) || 0;
        const delta = ((lastVal - firstVal) / range) * 100;
        teamKRProgressDelta += delta;
        teamKRCount++;
      }
    }

    // Team initiatives (already batch-loaded)
    const uniqueInits = initsByTeam.get(team.id) ?? new Map();

    const totalInitiatives = uniqueInits.size;
    let completed = 0;
    let blocked = 0;
    for (const row of Array.from(uniqueInits.values())) {
      if (row.initiativeStatus === "completed") {
        completed++;
        const created = new Date(row.initiativeCreatedAt!);
        const updated = new Date(row.initiativeUpdatedAt!);
        const days = Math.max(1, Math.floor((updated.getTime() - created.getTime()) / (1000 * 60 * 60 * 24)));
        totalCycleTimeDays += days;
        completedInitiativeCount++;
      }
      if (row.initiativeStatus === "blocked") blocked++;
    }

    // Velocity score
    const avgKRDelta = teamKRCount > 0 ? teamKRProgressDelta / teamKRCount : 0;
    const completedThisWeek = Array.from(uniqueInits.values()).filter(
      (r) => r.initiativeStatus === "completed" && r.initiativeUpdatedAt && new Date(r.initiativeUpdatedAt) >= weekStart
    ).length;
    const checkinRate = totalKRs > 0 ? (krsWithCheckin / totalKRs) * 100 : 0;

    const velocityScore = Math.max(0, Math.min(100, Math.round(
      (avgKRDelta * 0.5) +
      (completedThisWeek * 10 * 0.3) +
      (checkinRate * 0.1) +
      (0 * 0.1)
    )));

    const changePercent = 0;
    const trend: "up" | "down" | "flat" = "flat";

    totalKRsAcrossTeams += totalKRs;
    krsWithCheckinAcrossTeams += krsWithCheckin;

    teamResults.push({
      id: team.id,
      name: team.name,
      color: team.color,
      isDefault: team.isDefault ?? false,
      velocityScore,
      velocityChangePercent: changePercent,
      velocityTrend: trend,
      totalKRs,
      achievedKRs,
      onTrackKRs,
      atRiskKRs,
      behindKRs,
      totalInitiatives,
      completedInitiatives: completed,
      blockedInitiatives: blocked,
      checkinCompliancePercent: Math.round(checkinRate),
      stalledKRs,
    });

    // Generate pathways for this team
    if (stalledKRs.length > 0) {
      allPathways.push({
        id: `stalled-${team.id}`,
        type: "stalled_krs",
        title: `Resolve stalled KRs in ${team.name}`,
        description: `${stalledKRs.length} Key Result${stalledKRs.length > 1 ? "s" : ""} with no check-in in 14+ days`,
        impact: stalledKRs.length >= 3 ? "high" : stalledKRs.length >= 2 ? "medium" : "low",
        estimatedPoints: stalledKRs.length * 3,
        teamId: team.id,
        teamName: team.name,
        relatedEntities: stalledKRs.map((kr) => ({ id: kr.id, title: kr.title, type: "key_result" })),
      });
    }

    if (blocked > 0) {
      const blockedInits = Array.from(uniqueInits.values())
        .filter((r) => r.initiativeStatus === "blocked")
        .map((r) => ({ id: r.initiativeId, title: r.initiativeTitle, type: "initiative" }));
      allPathways.push({
        id: `blocked-${team.id}`,
        type: "blocked_initiatives",
        title: `Clear blockers in ${team.name}`,
        description: `${blocked} initiative${blocked > 1 ? "s" : ""} currently blocked`,
        impact: blocked >= 3 ? "high" : blocked >= 2 ? "medium" : "low",
        estimatedPoints: blocked * 4,
        teamId: team.id,
        teamName: team.name,
        relatedEntities: blockedInits,
      });
    }

    if (totalKRs > 0 && checkinRate < 50) {
      allPathways.push({
        id: `checkin-${team.id}`,
        type: "low_checkin_compliance",
        title: `Improve check-in cadence in ${team.name}`,
        description: `Only ${Math.round(checkinRate)}% of KRs had check-ins recently`,
        impact: checkinRate < 25 ? "high" : "medium",
        estimatedPoints: Math.round((50 - checkinRate) / 10) * 2,
        teamId: team.id,
        teamName: team.name,
        relatedEntities: [],
      });
    }
  }

  // Sort pathways by impact
  const impactOrder = { high: 0, medium: 1, low: 2 };
  allPathways.sort((a, b) => impactOrder[a.impact] - impactOrder[b.impact]);

  const overallCheckin = totalKRsAcrossTeams > 0
    ? Math.round((krsWithCheckinAcrossTeams / totalKRsAcrossTeams) * 100)
    : 0;

  const avgCycleTime = completedInitiativeCount > 0
    ? Math.round(totalCycleTimeDays / completedInitiativeCount)
    : null;

  return {
    teams: teamResults,
    timeToImpact: {
      checkinCompliancePercent: overallCheckin,
      avgInitiativeCycleTimeDays: avgCycleTime,
    },
    pathways: allPathways,
  };
}

// ============================================================================
// VELOCITY CALCULATION & SNAPSHOTS
// ============================================================================

export async function getAllActiveWorkspaces() {
  // Scheduled reads (including native issue sync and daily signals) must
  // stop during a lock. Self-hosted workspaces are always active.
  return db.select().from(workspaces).where(sql`NOT ${sql.raw(lockedWorkspaceSql("workspaces"))}`);
}

export async function getWorkspaceKRProgressDelta(
  workspaceId: string,
  weekStart: Date,
  weekEnd: Date
): Promise<number> {
  // Get all KRs in this workspace via plans -> objectives -> key results
  const wsPlans = await getWorkspacePlans(workspaceId);
  let totalDelta = 0;
  let krCount = 0;

  for (const plan of wsPlans) {
    const objs = await getPlanObjectives(plan.id);
    for (const obj of objs) {
      const krs = await getObjectiveKeyResults(obj.id);
      for (const kr of krs) {
        // Get check-ins in this time window
        const checkins = await db
          .select()
          .from(krCheckins)
          .where(
            and(
              eq(krCheckins.keyResultId, kr.id),
              gte(krCheckins.createdAt, weekStart),
              lte(krCheckins.createdAt, weekEnd)
            )
          )
          .orderBy(krCheckins.createdAt);

        if (checkins.length > 0) {
          const baseline = Number(kr.baseline) || 0;
          const target = Number(kr.target) || 100;
          const range = target - baseline || 1;
          const firstVal = Number(checkins[0].previousValue ?? kr.currentValue) || 0;
          const lastVal = Number(checkins[checkins.length - 1].newValue) || 0;
          const delta = ((lastVal - firstVal) / range) * 100;
          totalDelta += delta;
          krCount++;
        }
      }
    }
  }

  return krCount > 0 ? totalDelta / krCount : 0;
}

export async function getInitiativesCompletedThisWeek(
  workspaceId: string,
  weekStart: Date,
  weekEnd: Date
): Promise<number> {
  const result = await db
    .select({ count: count() })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        eq(initiatives.status, "completed"),
        gte(initiatives.updatedAt, weekStart),
        lte(initiatives.updatedAt, weekEnd)
      )
    );
  return result[0]?.count || 0;
}

export async function getCheckinRateThisWeek(
  workspaceId: string,
  weekStart: Date,
  weekEnd: Date
): Promise<number> {
  const wsPlans = await getWorkspacePlans(workspaceId);
  let totalKRs = 0;
  let krsWithCheckins = 0;

  for (const plan of wsPlans) {
    const objs = await getPlanObjectives(plan.id);
    for (const obj of objs) {
      const krs = await getObjectiveKeyResults(obj.id);
      for (const kr of krs) {
        totalKRs++;
        const checkins = await db
          .select({ count: count() })
          .from(krCheckins)
          .where(
            and(
              eq(krCheckins.keyResultId, kr.id),
              gte(krCheckins.createdAt, weekStart),
              lte(krCheckins.createdAt, weekEnd)
            )
          );
        if ((checkins[0]?.count || 0) > 0) {
          krsWithCheckins++;
        }
      }
    }
  }

  return totalKRs > 0 ? (krsWithCheckins / totalKRs) * 100 : 0;
}

export async function getBlockersResolvedThisWeek(
  workspaceId: string,
  weekStart: Date,
  weekEnd: Date
): Promise<number> {
  // Count initiatives that moved out of "blocked" status this week
  const result = await db
    .select({ count: count() })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        ne(initiatives.status, "blocked"),
        gte(initiatives.updatedAt, weekStart),
        lte(initiatives.updatedAt, weekEnd)
      )
    );
  // This is an approximation - counts non-blocked initiatives updated this week
  return result[0]?.count || 0;
}

export async function calculateAndCreateVelocitySnapshot(
  workspaceId: string
): Promise<void> {
  const now = new Date();
  // Calculate week boundaries (Monday to Sunday)
  const dayOfWeek = now.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() + mondayOffset);
  weekStart.setHours(0, 0, 0, 0);

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);
  weekEnd.setHours(23, 59, 59, 999);

  const krProgressDelta = await getWorkspaceKRProgressDelta(workspaceId, weekStart, weekEnd);
  const initiativesCompleted = await getInitiativesCompletedThisWeek(workspaceId, weekStart, weekEnd);
  const checkinRate = await getCheckinRateThisWeek(workspaceId, weekStart, weekEnd);
  const blockersResolved = await getBlockersResolvedThisWeek(workspaceId, weekStart, weekEnd);

  // Velocity formula from PRD
  const velocityPoints =
    (krProgressDelta * 0.5) +
    (initiativesCompleted * 10 * 0.3) +
    (checkinRate * 0.1) +
    (blockersResolved * 5 * 0.1);

  const weekStartStr = weekStart.toISOString().split("T")[0];
  const weekEndStr = weekEnd.toISOString().split("T")[0];

  // Upsert: delete existing snapshot for this week, then insert
  await db.delete(velocitySnapshots).where(
    and(
      eq(velocitySnapshots.workspaceId, workspaceId),
      eq(velocitySnapshots.weekStartDate, weekStartStr)
    )
  );

  await db.insert(velocitySnapshots).values({
    workspaceId,
    weekStartDate: weekStartStr,
    weekEndDate: weekEndStr,
    krProgressDelta: String(Math.round(krProgressDelta * 100) / 100),
    initiativesCompleted,
    checkinRate: String(Math.round(checkinRate * 100) / 100),
    blockersResolved,
    velocityPoints: String(Math.round(velocityPoints * 100) / 100),
  });
}

export async function getVelocityHistory(workspaceId: string, limit = 12) {
  return db
    .select()
    .from(velocitySnapshots)
    .where(
      and(
        eq(velocitySnapshots.workspaceId, workspaceId),
        sql`${velocitySnapshots.planId} IS NULL`
      )
    )
    .orderBy(desc(velocitySnapshots.weekStartDate))
    .limit(limit);
}

// ============================================================================
// PULSE INSIGHT HELPERS
// ============================================================================

export async function recentInsightExists(
  workspaceId: string,
  entityId: string,
  insightType: string
): Promise<boolean> {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const result = await db
    .select({ count: count() })
    .from(pulseInsights)
    .where(
      and(
        eq(pulseInsights.workspaceId, workspaceId),
        eq(pulseInsights.relatedEntityId, entityId),
        eq(pulseInsights.insightType, insightType as any),
        gte(pulseInsights.createdAt, oneDayAgo)
      )
    );
  return (result[0]?.count || 0) > 0;
}

export async function createPulseInsight(data: {
  workspaceId: string;
  insightType: "blocker" | "risk" | "velocity_change" | "reminder" | "recommendation";
  title: string;
  description?: string;
  severity: "low" | "medium" | "high";
  relatedEntityType?: string;
  relatedEntityId?: string;
}) {
  return db.insert(pulseInsights).values(data).returning();
}

// ============================================================================
// EMAIL NOTIFICATION HELPERS
// ============================================================================

/**
 * Get pending (active) KRs owned by a user within a workspace
 */
export async function getUserPendingKRs(workspaceId: string, userId: string) {
  return db
    .select({
      id: keyResults.id,
      title: keyResults.title,
      status: keyResults.status,
      currentValue: keyResults.currentValue,
      target: keyResults.target,
    })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        eq(keyResults.ownerId, userId),
        ne(keyResults.status, "achieved"),
        ne(keyResults.status, "not_started"),
      )
    );
}

/**
 * Get notification preferences for a specific user + type
 */
export async function getNotificationPreferencesForType(
  userId: string,
  type: string,
): Promise<{ emailEnabled: boolean; inAppEnabled: boolean; frequency: string }> {
  const prefs = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.notificationType, type as any),
      )
    )
    .limit(1);

  if (prefs[0]) {
    return {
      emailEnabled: prefs[0].emailEnabled ?? true,
      inAppEnabled: prefs[0].inAppEnabled ?? true,
      frequency: prefs[0].frequency ?? "realtime",
    };
  }
  return { emailEnabled: true, inAppEnabled: true, frequency: "realtime" };
}

/**
 * Get pulse insights created since a given date for a workspace
 */
export async function getNewInsightsSince(
  workspaceId: string,
  since: Date,
  insightType?: string,
) {
  const conditions = [
    eq(pulseInsights.workspaceId, workspaceId),
    gte(pulseInsights.createdAt, since),
  ];
  if (insightType) {
    conditions.push(eq(pulseInsights.insightType, insightType as any));
  }
  return db
    .select()
    .from(pulseInsights)
    .where(and(...conditions));
}

/**
 * When the batched alert digest for this (user, workspace, alert type) last
 * went out; null before the first send.
 */
export async function getAlertDigestWatermark(
  userId: string,
  workspaceId: string,
  notificationType: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ lastSentAt: alertDigestWatermarks.lastSentAt })
    .from(alertDigestWatermarks)
    .where(
      and(
        eq(alertDigestWatermarks.userId, userId),
        eq(alertDigestWatermarks.workspaceId, workspaceId),
        eq(alertDigestWatermarks.notificationType, notificationType as any),
      ),
    )
    .limit(1);
  return row?.lastSentAt ?? null;
}

/**
 * Record that the digest for this (user, workspace, alert type) was sent now.
 */
export async function updateLastDigestSent(
  userId: string,
  workspaceId: string,
  notificationType: string,
) {
  const now = new Date();
  await db
    .insert(alertDigestWatermarks)
    .values({
      userId,
      workspaceId,
      notificationType: notificationType as any,
      lastSentAt: now,
    })
    .onConflictDoUpdate({
      target: [
        alertDigestWatermarks.userId,
        alertDigestWatermarks.workspaceId,
        alertDigestWatermarks.notificationType,
      ],
      set: { lastSentAt: now },
    });
}

/**
 * Get workspace members with their user info
 */
export async function getWorkspaceMembersWithUsers(workspaceId: string) {
  return db
    .select({
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      email: users.email,
      fullName: users.fullName,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId));
}

// ============================================================================
// KR RELATIONSHIP OPERATIONS
// ============================================================================

async function createKrRelationship(data: InsertKrRelationship): Promise<KrRelationship> {
  const result = await db.insert(krRelationships).values(data).returning();
  const rel = result[0];
  // Log alignment event — look up workspace from KR → objective → plan
  const kr = await getKeyResult(data.krId);
  if (kr) {
    const obj = await db.select().from(objectives).where(eq(objectives.id, kr.objectiveId)).limit(1);
    if (obj[0]) {
      const plan = await db.select().from(plans).where(eq(plans.id, obj[0].planId)).limit(1);
      if (plan[0]) {
        logStrategyEvent({
          workspaceId: plan[0].workspaceId,
          eventType: "alignment_created",
          entityType: "kr_relationship",
          entityId: rel.id,
          teamId: plan[0].teamId ?? undefined,
          source: "manual",
          payload: { krId: data.krId, relatedKrId: data.relatedKrId, type: data.relationshipType },
        });
      }
    }
  }
  return rel;
}

async function deleteKrRelationship(id: string): Promise<void> {
  await db.delete(krRelationships).where(eq(krRelationships.id, id));
}

export async function getWorkspaceKrRelationships(workspaceId: string): Promise<KrRelationship[]> {
  return db
    .select({
      id: krRelationships.id,
      krId: krRelationships.krId,
      relatedKrId: krRelationships.relatedKrId,
      relationshipType: krRelationships.relationshipType,
      createdAt: krRelationships.createdAt,
    })
    .from(krRelationships)
    .innerJoin(keyResults, eq(krRelationships.krId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId));
}

// ============================================================================
// BETA APPLICATION OPERATIONS
// ============================================================================

export async function createBetaApplication(data: InsertBetaApplication): Promise<BetaApplication> {
  const result = await db
    .insert(betaApplications)
    .values({ ...data, email: data.email.toLowerCase() })
    .returning();
  return result[0];
}

export async function getBetaApplicationByEmail(email: string): Promise<BetaApplication | undefined> {
  const result = await db
    .select()
    .from(betaApplications)
    .where(eq(betaApplications.email, email.toLowerCase()))
    .limit(1);
  return result[0];
}

export async function getAllBetaApplications(opts: {
  status?: string;
  limit?: number;
  offset?: number;
}) {
  const conditions = [];
  if (opts.status) {
    conditions.push(eq(betaApplications.status, opts.status as any));
  }

  const query = db
    .select({
      application: betaApplications,
      reviewer: {
        id: users.id,
        fullName: users.fullName,
        email: users.email,
      },
    })
    .from(betaApplications)
    .leftJoin(users, eq(betaApplications.reviewedByUserId, users.id))
    .orderBy(desc(betaApplications.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);

  if (conditions.length > 0) {
    return query.where(and(...conditions));
  }
  return query;
}

export async function updateBetaApplication(
  id: string,
  data: {
    status?: string;
    reviewedByUserId?: string;
    reviewedAt?: Date;
    adminNotes?: string;
  }
): Promise<BetaApplication | undefined> {
  const result = await db
    .update(betaApplications)
    .set({ ...data, status: data.status as any, updatedAt: new Date() })
    .where(eq(betaApplications.id, id))
    .returning();
  return result[0];
}

export async function getBetaApplicationStats() {
  const result = await db
    .select({
      status: betaApplications.status,
      count: count(),
    })
    .from(betaApplications)
    .groupBy(betaApplications.status);

  const stats = { pending: 0, approved: 0, rejected: 0, total: 0 };
  for (const row of result) {
    const c = Number(row.count);
    if (row.status === "pending") stats.pending = c;
    else if (row.status === "approved") stats.approved = c;
    else if (row.status === "rejected") stats.rejected = c;
    stats.total += c;
  }
  return stats;
}

// ============================================================================
// SYSTEM ADMIN OPERATIONS
// ============================================================================

export async function getAllPlatformUsers(opts: {
  status?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const conditions = [];
  if (opts.status) {
    conditions.push(eq(users.status, opts.status as any));
  }
  if (opts.search) {
    const searchTerm = `%${opts.search}%`;
    conditions.push(
      or(
        sql`${users.fullName} ILIKE ${searchTerm}`,
        sql`${users.email} ILIKE ${searchTerm}`
      )!
    );
  }

  const workspaceCountSq = db
    .select({ count: count().as("ws_count"), userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .groupBy(workspaceMembers.userId)
    .as("ws_count_sq");

  const query = db
    .select({
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      jobTitle: users.jobTitle,
      status: users.status,
      isSystemAdmin: users.isSystemAdmin,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
      workspaceCount: sql<number>`COALESCE(${workspaceCountSq.count}, 0)`.as("workspace_count"),
    })
    .from(users)
    .leftJoin(workspaceCountSq, eq(users.id, workspaceCountSq.userId))
    .orderBy(desc(users.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);

  if (conditions.length > 0) {
    return query.where(and(...conditions));
  }
  return query;
}

export async function getPlatformStats() {
  const [totalUsers, activeUsers, totalWorkspaces] = await Promise.all([
    db.select({ count: count() }).from(users),
    db.select({ count: count() }).from(users).where(eq(users.status, "active")),
    db.select({ count: count() }).from(workspaces),
  ]);

  return {
    totalUsers: Number(totalUsers[0]?.count ?? 0),
    activeUsers: Number(activeUsers[0]?.count ?? 0),
    totalWorkspaces: Number(totalWorkspaces[0]?.count ?? 0),
  };
}

export async function softDeleteUser(userId: string) {
  await db
    .update(users)
    .set({
      status: "deleted",
      fullName: "Deleted User",
      email: `deleted_${userId}@removed.local`,
      passwordHash: null,
      jobTitle: null,
      avatarUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
  await endUserSessions(userId);
}

export async function getAllBetaFeedback(opts: { limit?: number; offset?: number }) {
  return db
    .select({
      feedback: betaFeedback,
      user: {
        id: users.id,
        fullName: users.fullName,
        email: users.email,
      },
      workspace: {
        id: workspaces.id,
        name: workspaces.name,
      },
    })
    .from(betaFeedback)
    .leftJoin(users, eq(betaFeedback.userId, users.id))
    .leftJoin(workspaces, eq(betaFeedback.workspaceId, workspaces.id))
    .orderBy(desc(betaFeedback.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);
}

// ============================================================================
// INTEGRATION OPERATIONS
// ============================================================================

export async function createIntegration(data: {
  workspaceId: string;
  integrationType: string; // widened: accepts native ("jira"|"linear"|"clickup"|"slack") + composio catalog keys
  integrationName?: string;
  credentials: any;
  configuration?: any;
  lastSyncedAt?: Date | null;
}) {
  const result = await db
    .insert(integrations)
    .values(data)
    .returning();
  return result[0];
}

export async function getWorkspaceIntegrations(workspaceId: string) {
  return db
    .select()
    .from(integrations)
    .where(eq(integrations.workspaceId, workspaceId))
    .orderBy(desc(integrations.createdAt));
}

export async function getIntegrationByType(workspaceId: string, type: string) {
  const result = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.integrationType, type as any)
      )
    )
    .limit(1);
  return result[0] || null;
}

export async function getIntegrationCatalogRow(catalogKey: string): Promise<IntegrationCatalogEntry | null> {
  const result = await db
    .select()
    .from(integrationCatalog)
    .where(eq(integrationCatalog.catalogKey, catalogKey))
    .limit(1);
  return result[0] || null;
}

/**
 * Batch sibling of getIntegrationCatalogRow: one query for many catalog keys
 * (Drizzle inArray) instead of one round trip per key. Callers map the
 * returned rows by catalogKey themselves.
 */
export async function getIntegrationCatalogRows(catalogKeys: string[]): Promise<IntegrationCatalogEntry[]> {
  if (catalogKeys.length === 0) return [];
  return db
    .select()
    .from(integrationCatalog)
    .where(inArray(integrationCatalog.catalogKey, catalogKeys));
}

export async function setCatalogSupportedActions(catalogKey: string, actions: ActionMapping[]): Promise<void> {
  await db
    .update(integrationCatalog)
    .set({ supportedActions: actions, updatedAt: new Date() })
    .where(eq(integrationCatalog.catalogKey, catalogKey));
}

// ── External Signals Fabric (workspace_signals) ─────────────────────────────
// Single-statement helpers only — never wrap in a transaction (pool-contention rule).

export async function upsertWorkspaceSignal(data: InsertWorkspaceSignal): Promise<void> {
  await db
    .insert(workspaceSignals)
    .values(data)
    .onConflictDoUpdate({
      target: [
        workspaceSignals.workspaceId,
        workspaceSignals.source,
        workspaceSignals.signalKey,
        workspaceSignals.observedAt,
        workspaceSignals.dimensionsHash,
      ],
      set: {
        value: data.value ?? null,
        unit: data.unit ?? null,
        dimensions: data.dimensions ?? {},
        rawRef: data.rawRef ?? null,
        capturedAt: new Date(),
      },
    });
}

export async function getRecentWorkspaceSignals(
  workspaceId: string,
  opts: { sinceDays?: number; source?: string; limit?: number } = {},
): Promise<WorkspaceSignal[]> {
  const rawDays = Number(opts.sinceDays);
  const sinceDays = Number.isFinite(rawDays) && rawDays > 0 ? Math.min(rawDays, 365) : 30;
  const rawLimit = Number(opts.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 200;
  const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
  const conds = [eq(workspaceSignals.workspaceId, workspaceId), gte(workspaceSignals.observedAt, since)];
  if (opts.source) conds.push(eq(workspaceSignals.source, opts.source));
  return db.select().from(workspaceSignals).where(and(...conds))
    .orderBy(desc(workspaceSignals.observedAt)).limit(limit);
}

// ── External Signals Fabric — signal_kr_links ────────────────────────────────
// Single-statement helpers only — never wrap in a transaction (pool-contention rule).

export async function createSignalKrLink(data: InsertSignalKrLink): Promise<SignalKrLink> {
  const [row] = await db.insert(signalKrLinks).values(data).returning();
  return row;
}

export async function getSignalKrLinks(
  workspaceId: string,
  opts: { keyResultId?: string; status?: SignalKrLink["status"]; linkType?: SignalKrLink["linkType"] } = {},
): Promise<SignalKrLink[]> {
  const conds = [eq(signalKrLinks.workspaceId, workspaceId)];
  if (opts.keyResultId) conds.push(eq(signalKrLinks.keyResultId, opts.keyResultId));
  if (opts.status) conds.push(eq(signalKrLinks.status, opts.status));
  if (opts.linkType) conds.push(eq(signalKrLinks.linkType, opts.linkType));
  return db.select().from(signalKrLinks).where(and(...conds));
}

export async function getSignalKrLinkById(workspaceId: string, id: string): Promise<SignalKrLink | undefined> {
  const [row] = await db.select().from(signalKrLinks)
    .where(and(eq(signalKrLinks.id, id), eq(signalKrLinks.workspaceId, workspaceId)));
  return row;
}

/** R6: reversible lifecycle — confirm/reject flips status (rejected → confirmed allowed). */
export async function updateSignalKrLinkStatus(
  workspaceId: string,
  id: string,
  status: SignalKrLink["status"],
  confirmedByUserId: string | null,
): Promise<SignalKrLink | undefined> {
  const [row] = await db.update(signalKrLinks)
    .set({ status, confirmedByUserId: status === "confirmed" ? confirmedByUserId : null, updatedAt: new Date() })
    .where(and(eq(signalKrLinks.id, id), eq(signalKrLinks.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function deleteSignalKrLink(workspaceId: string, id: string): Promise<void> {
  await db.delete(signalKrLinks)
    .where(and(eq(signalKrLinks.id, id), eq(signalKrLinks.workspaceId, workspaceId)));
}

/** R4: latest observation for one series, for the value-feed delta. */
export async function getLatestSignalForSeries(
  workspaceId: string,
  source: string,
  signalKey: string,
  dimensionsHash: string,
): Promise<{ value: number | null; observedAt: Date } | undefined> {
  const [row] = await db
    .select({ value: workspaceSignals.value, observedAt: workspaceSignals.observedAt })
    .from(workspaceSignals)
    .where(and(
      eq(workspaceSignals.workspaceId, workspaceId),
      eq(workspaceSignals.source, source),
      eq(workspaceSignals.signalKey, signalKey),
      eq(workspaceSignals.dimensionsHash, dimensionsHash),
    ))
    .orderBy(desc(workspaceSignals.observedAt))
    .limit(1);
  return row;
}

/** CS detector (spec §3c step 1): full daily series for one signal over a lookback
 * window. Capped at 35d — the detector's baseline never looks further back; larger
 * sinceDays values are silently clamped, invalid (≤0/NaN) default to 35.
 * Results are ordered newest-first. */
export async function getSignalSeriesHistory(
  workspaceId: string,
  source: string,
  signalKey: string,
  dimensionsHash: string,
  sinceDays = 35,
): Promise<Array<{ value: number | null; observedAt: Date }>> {
  const days = Number.isFinite(sinceDays) && sinceDays > 0 ? Math.min(sinceDays, 35) : 35;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return db
    .select({ value: workspaceSignals.value, observedAt: workspaceSignals.observedAt })
    .from(workspaceSignals)
    .where(
      and(
        eq(workspaceSignals.workspaceId, workspaceId),
        eq(workspaceSignals.source, source),
        eq(workspaceSignals.signalKey, signalKey),
        eq(workspaceSignals.dimensionsHash, dimensionsHash),
        gte(workspaceSignals.observedAt, since),
      ),
    )
    .orderBy(desc(workspaceSignals.observedAt));
}

/** All Key Results in a workspace (KR → objective → plan → workspace), for the suggest matcher.
 * Intentionally unbounded — this is an internal input to the on-read suggest matcher, not an API response. */
export async function getKeyResultsForWorkspace(
  workspaceId: string,
): Promise<Array<{ id: string; title: string; unit: string | null }>> {
  return db
    .select({ id: keyResults.id, title: keyResults.title, unit: keyResults.unit })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId));
}

async function updateIntegration(id: string, data: Partial<{
  credentials: any;
  configuration: any;
  status: "active" | "error" | "disconnected";
  integrationName: string;
  lastSyncedAt: Date;
}>) {
  const result = await db
    .update(integrations)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(integrations.id, id))
    .returning();
  return result[0];
}

async function deleteIntegration(id: string) {
  await db.delete(integrations).where(eq(integrations.id, id));
}

/**
 * Atomic single-key jsonb write. COALESCE because configuration is nullable.
 * Avoids read-merge-write clobbering of sibling keys (PostHog project picker F-C).
 * `key` must be an alphanumeric/underscore identifier — validated before reaching sql.raw.
 */
export async function setIntegrationConfigKey(integrationId: string, key: string, value: string): Promise<void> {
  if (!/^[A-Za-z0-9_]+$/.test(key)) {
    throw new Error(`setIntegrationConfigKey: invalid config key "${key}"`);
  }
  await db.execute(sql`
    UPDATE integrations
    SET configuration = jsonb_set(COALESCE(configuration, '{}'::jsonb), ${sql.raw(`'{${key}}'`)}, to_jsonb(${value}::text), true),
        updated_at = now()
    WHERE id = ${integrationId}
  `);
}

/**
 * Returns all active Composio-substrate integrations for a workspace.
 * Used by getComposioSkills to build per-app lazy skills at request time.
 * No return-type annotation — inferred from Drizzle (matches getIntegrationByType pattern).
 */
export async function getConnectedComposioIntegrations(workspaceId: string) {
  return db
    .select()
    .from(integrations)
    .where(and(
      eq(integrations.workspaceId, workspaceId),
      eq(integrations.substrate, "composio"),
      eq(integrations.status, "active"),
    ));
}

/**
 * Returns true if the workspace has at least one connected integration
 * (GitHub, Jira, Linear, Slack, etc). Used by the dashboard CalibratingHero
 * to decide whether to show the integration nudge.
 *
 * "Connected" = `integrations.status = 'active'` per the integrationStatusEnum
 * (`['active', 'error', 'disconnected']` in shared/schema.ts). The 'active'
 * value is the canonical "integration is working" state.
 */
export async function hasAnyIntegrationConnected(workspaceId: string): Promise<boolean> {
  const rows = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.status, "active"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * True if the workspace has the given OAuth integration type connected
 * ("connected" = integrations.status = 'active'). Cheap indexed read.
 */
/** An active connection Pace's native tools can use; a Composio row has its own tools. */
export async function isNativeIntegrationConnected(workspaceId: string, type: string): Promise<boolean> {
  const rows = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.integrationType, type),
        eq(integrations.status, "active"),
        eq(integrations.substrate, "native"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function isIntegrationTypeConnected(
  workspaceId: string,
  type: string, // widened: accepts native ("jira"|"linear"|"clickup"|"slack") + composio catalog keys
): Promise<boolean> {
  const rows = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.integrationType, type),
        eq(integrations.status, "active"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Returns the createdAt of the most recently-created plan in this workspace,
 * or null if the workspace has no plans yet. Used by the dashboard /for-you
 * route to drive the calibration window state. Targeted query (LIMIT 1) avoids
 * pulling every plan just to read one timestamp.
 */
export async function getNewestPlanCreatedAt(workspaceId: string): Promise<Date | null> {
  const rows = await db
    .select({ createdAt: plans.createdAt })
    .from(plans)
    .where(eq(plans.workspaceId, workspaceId))
    .orderBy(desc(plans.createdAt))
    .limit(1);
  return rows[0]?.createdAt ?? null;
}

/**
 * Returns the most recently-connected active integration if it was connected
 * within the last `withinSeconds` window (default 60s), else null. The 60-second
 * window is wide enough to catch the user returning from /integrations after a
 * successful OAuth round-trip but narrow enough to avoid stale notifications.
 *
 * Used by the dashboard to fire a one-time Sonner toast acknowledging the
 * connection ("Pace can see your GitHub now.").
 */
export async function getRecentlyConnectedIntegration(
  workspaceId: string,
  withinSeconds: number = 60,
): Promise<{ type: string; connectedAt: Date } | null> {
  const cutoff = new Date(Date.now() - withinSeconds * 1000);
  const rows = await db
    .select({ type: integrations.integrationType, connectedAt: integrations.createdAt })
    .from(integrations)
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.status, "active"),
        gte(integrations.createdAt, cutoff),
      ),
    )
    .orderBy(desc(integrations.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

// ============================================================================
// AGENT ACTION OPERATIONS
// ============================================================================

export async function createAgentAction(data: InsertAgentAction): Promise<AgentAction> {
  const result = await db.insert(agentActions).values(data).returning();
  // Every proposal comes through here. A failed notice never fails the proposal.
  await notifyActionProposed(result[0]).catch((err) =>
    console.error("[notify] action proposed notice failed:", err),
  );
  return result[0];
}

export async function getAgentAction(id: string): Promise<AgentAction | null> {
  const result = await db
    .select()
    .from(agentActions)
    .where(eq(agentActions.id, id))
    .limit(1);
  return result[0] || null;
}

async function updateAgentAction(
  id: string,
  data: Partial<{
    status: "proposed" | "approved" | "executing" | "completed" | "failed" | "rejected" | "expired";
    approvedByUserId: string;
    approvedAt: Date;
    executedAt: Date;
    executionResult: any;
    errorMessage: string;
    actionPayload: Record<string, unknown>;
  }>
) {
  const result = await db
    .update(agentActions)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(agentActions.id, id))
    .returning();
  return result[0];
}

/** Conditional status transition (compare-and-swap). Returns the row only if the WHERE
 *  matched (status was `fromStatus`); undefined means another writer already moved it. */
export async function updateAgentActionIfStatus(
  id: string,
  fromStatus: "proposed" | "approved" | "executing",
  data: Partial<{ status: "approved" | "executing" | "completed" | "failed"; approvedByUserId: string; approvedAt: Date }>,
) {
  const result = await db
    .update(agentActions)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(agentActions.id, id), eq(agentActions.status, fromStatus)))
    .returning();
  return result[0]; // undefined if no row matched the status precondition
}

/** Card-bridge tail (a): link the given proposed agent actions to the assistant
 *  message that proposed them, so their approval card re-renders on reload.
 *  One discrete UPDATE; no-op on empty input. NEVER wrapped in a transaction and
 *  not held across a network call (PR #105 pool IRON RULE). */
export async function setAgentActionsMessageId(ids: string[], messageId: string): Promise<void> {
  if (ids.length === 0) return;
  await db.update(agentActions).set({ messageId }).where(inArray(agentActions.id, ids));
}

/**
 * Build the WHERE conditions shared by `getWorkspaceAgentActions` and
 * `countWorkspaceAgentActions`. Translates the public `relatedEntityType` /
 * `relatedEntityId` filter onto the underlying `linkedInitiativeId` /
 * `linkedKeyResultId` columns so callers don't need to know the schema
 * shape.
 *
 * Supported entity types: "initiative" -> linkedInitiativeId,
 *                         "key_result" -> linkedKeyResultId.
 * Any other entity type (or a type without an id) is ignored so the
 * endpoint stays forward-compatible if/when we add more linked columns.
 */
function buildAgentActionFilters(
  workspaceId: string,
  filters?: {
    status?: string;
    actionType?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    conversationId?: string;
    /** F3 17A: hide nightly cards from anyone who is not a workspace owner. */
    excludeNightly?: boolean;
  }
) {
  const conditions = [eq(agentActions.workspaceId, workspaceId)];

  if (filters?.status) {
    conditions.push(eq(agentActions.status, filters.status as any));
  }
  if (filters?.actionType) {
    conditions.push(eq(agentActions.actionType, filters.actionType as any));
  }
  if (filters?.conversationId) {
    conditions.push(eq(agentActions.conversationId, filters.conversationId));
  }
  if (filters?.excludeNightly) {
    conditions.push(sql`coalesce(${agentActions.actionPayload}->>'source', '') <> 'nightly_cycle'`);
  }
  if (filters?.relatedEntityType && filters?.relatedEntityId) {
    if (filters.relatedEntityType === "initiative") {
      conditions.push(eq(agentActions.linkedInitiativeId, filters.relatedEntityId));
    } else if (filters.relatedEntityType === "key_result") {
      conditions.push(eq(agentActions.linkedKeyResultId, filters.relatedEntityId));
    }
  }

  return conditions;
}

export async function getWorkspaceAgentActions(
  workspaceId: string,
  filters?: {
    status?: string;
    actionType?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    conversationId?: string;
    /** F3 17A: hide nightly cards from anyone who is not a workspace owner. */
    excludeNightly?: boolean;
    limit?: number;
    offset?: number;
  }
) {
  const conditions = buildAgentActionFilters(workspaceId, filters);

  return db
    .select({
      action: agentActions,
      initiatedBy: {
        id: users.id,
        fullName: users.fullName,
        email: users.email,
      },
    })
    .from(agentActions)
    .leftJoin(users, eq(agentActions.initiatedByUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(agentActions.createdAt))
    .limit(filters?.limit ?? 50)
    .offset(filters?.offset ?? 0);
}

export async function countWorkspaceAgentActions(
  workspaceId: string,
  filters?: {
    status?: string;
    actionType?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    conversationId?: string;
    /** F3 17A: hide nightly cards from anyone who is not a workspace owner. */
    excludeNightly?: boolean;
  }
): Promise<number> {
  const conditions = buildAgentActionFilters(workspaceId, filters);
  const [row] = await db
    .select({ total: count() })
    .from(agentActions)
    .where(and(...conditions));
  return row?.total ?? 0;
}

export async function expireStaleActions() {
  const now = new Date();
  const result = await db
    .update(agentActions)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(agentActions.status, "proposed"),
        lt(agentActions.expiresAt, now)
      )
    )
    .returning();
  return result.length;
}

// ============================================================================
// STRATEGY ROOM OPERATIONS
// ============================================================================

export async function createStrategyRoom(data: InsertStrategyRoom) {
  const [room] = await db.insert(strategyRooms).values(data).returning();

  // Add creator as facilitator participant
  await db.insert(strategyRoomParticipants).values({
    roomId: room.id,
    userId: data.createdByUserId,
    role: "facilitator",
  });

  return room;
}

export async function getStrategyRoom(roomId: string) {
  const [room] = await db
    .select()
    .from(strategyRooms)
    .where(eq(strategyRooms.id, roomId));

  if (!room) return null;

  const participants = await db
    .select({
      id: strategyRoomParticipants.id,
      roomId: strategyRoomParticipants.roomId,
      userId: strategyRoomParticipants.userId,
      role: strategyRoomParticipants.role,
      joinedAt: strategyRoomParticipants.joinedAt,
      leftAt: strategyRoomParticipants.leftAt,
      userName: users.fullName,
      userEmail: users.email,
    })
    .from(strategyRoomParticipants)
    .leftJoin(users, eq(strategyRoomParticipants.userId, users.id))
    .where(
      and(
        eq(strategyRoomParticipants.roomId, roomId),
        isNull(strategyRoomParticipants.leftAt)
      )
    );

  const [msgCount] = await db
    .select({ count: count() })
    .from(pulseMessages)
    .innerJoin(pulseConversations, eq(pulseMessages.conversationId, pulseConversations.id))
    .where(eq(pulseConversations.strategyRoomId, roomId));

  const decisions = await db
    .select()
    .from(strategicDecisions)
    .where(eq(strategicDecisions.roomId, roomId))
    .orderBy(desc(strategicDecisions.createdAt));

  return {
    ...room,
    participants,
    messageCount: msgCount?.count ?? 0,
    decisions,
  };
}

export async function getWorkspaceStrategyRooms(
  workspaceId: string,
  filters?: { status?: string; roomType?: string; planId?: string; limit?: number; offset?: number }
) {
  const conditions = [eq(strategyRooms.workspaceId, workspaceId)];

  if (filters?.status) {
    conditions.push(eq(strategyRooms.status, filters.status as any));
  }
  if (filters?.roomType) {
    conditions.push(eq(strategyRooms.roomType, filters.roomType as any));
  }
  if (filters?.planId) {
    conditions.push(eq(strategyRooms.planId, filters.planId));
  }

  const rooms = await db
    .select({
      id: strategyRooms.id,
      workspaceId: strategyRooms.workspaceId,
      title: strategyRooms.title,
      description: strategyRooms.description,
      roomType: strategyRooms.roomType,
      status: strategyRooms.status,
      createdByUserId: strategyRooms.createdByUserId,
      planId: strategyRooms.planId,
      teamId: strategyRooms.teamId,
      startedAt: strategyRooms.startedAt,
      completedAt: strategyRooms.completedAt,
      createdAt: strategyRooms.createdAt,
      updatedAt: strategyRooms.updatedAt,
      createdByName: users.fullName,
    })
    .from(strategyRooms)
    .leftJoin(users, eq(strategyRooms.createdByUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(strategyRooms.updatedAt))
    .limit(filters?.limit ?? 50)
    .offset(filters?.offset ?? 0);

  // Get participant counts and last activity for each room
  const roomIds = rooms.map((r) => r.id);
  if (roomIds.length === 0) return [];

  const participantCounts = await db
    .select({
      roomId: strategyRoomParticipants.roomId,
      count: count(),
    })
    .from(strategyRoomParticipants)
    .where(
      and(
        inArray(strategyRoomParticipants.roomId, roomIds),
        isNull(strategyRoomParticipants.leftAt)
      )
    )
    .groupBy(strategyRoomParticipants.roomId);

  const countMap = new Map(participantCounts.map((p) => [p.roomId, p.count]));

  return rooms.map((room) => ({
    ...room,
    participantCount: countMap.get(room.id) ?? 0,
  }));
}

async function updateStrategyRoom(
  roomId: string,
  updates: Partial<Pick<StrategyRoom, "title" | "description" | "status" | "summary" | "completedAt">>
) {
  const [room] = await db
    .update(strategyRooms)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(strategyRooms.id, roomId))
    .returning();
  return room;
}

export async function addRoomParticipant(roomId: string, userId: string, role: "facilitator" | "participant" | "observer" = "participant") {
  const [participant] = await db
    .insert(strategyRoomParticipants)
    .values({ roomId, userId, role })
    .onConflictDoNothing()
    .returning();
  return participant;
}

export async function removeRoomParticipant(roomId: string, userId: string) {
  const [participant] = await db
    .update(strategyRoomParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(strategyRoomParticipants.roomId, roomId),
        eq(strategyRoomParticipants.userId, userId),
        isNull(strategyRoomParticipants.leftAt)
      )
    )
    .returning();
  return participant;
}

export async function getRoomParticipants(roomId: string) {
  return db
    .select({
      id: strategyRoomParticipants.id,
      roomId: strategyRoomParticipants.roomId,
      userId: strategyRoomParticipants.userId,
      role: strategyRoomParticipants.role,
      joinedAt: strategyRoomParticipants.joinedAt,
      leftAt: strategyRoomParticipants.leftAt,
      userName: users.fullName,
      userEmail: users.email,
    })
    .from(strategyRoomParticipants)
    .leftJoin(users, eq(strategyRoomParticipants.userId, users.id))
    .where(
      and(
        eq(strategyRoomParticipants.roomId, roomId),
        isNull(strategyRoomParticipants.leftAt)
      )
    );
}

// ============================================================================
// STRATEGIC DECISION OPERATIONS
// ============================================================================

export async function createStrategicDecision(data: InsertStrategicDecision) {
  const [decision] = await db.insert(strategicDecisions).values(data).returning();

  // Log strategy event
  logStrategyEvent({
    workspaceId: data.workspaceId,
    eventType: "decision_made",
    entityType: "decision",
    entityId: decision.id,
    userId: data.decidedByUserId,
    payload: {
      title: data.title,
      status: data.status,
      impact: data.impact,
      roomId: data.roomId || null,
      planId: data.planId || null,
    },
  });

  return decision;
}

export async function getWorkspaceDecisions(
  workspaceId: string,
  filters?: {
    status?: string;
    planId?: string;
    roomId?: string;
    impact?: string;
    limit?: number;
    offset?: number;
  }
) {
  const conditions = [eq(strategicDecisions.workspaceId, workspaceId)];

  if (filters?.status) {
    conditions.push(eq(strategicDecisions.status, filters.status as any));
  }
  if (filters?.planId) {
    conditions.push(eq(strategicDecisions.planId, filters.planId));
  }
  if (filters?.roomId) {
    conditions.push(eq(strategicDecisions.roomId, filters.roomId));
  }
  if (filters?.impact) {
    conditions.push(eq(strategicDecisions.impact, filters.impact as any));
  }

  return db
    .select({
      id: strategicDecisions.id,
      workspaceId: strategicDecisions.workspaceId,
      roomId: strategicDecisions.roomId,
      planId: strategicDecisions.planId,
      title: strategicDecisions.title,
      description: strategicDecisions.description,
      rationale: strategicDecisions.rationale,
      status: strategicDecisions.status,
      impact: strategicDecisions.impact,
      decidedByUserId: strategicDecisions.decidedByUserId,
      linkedObjectiveId: strategicDecisions.linkedObjectiveId,
      linkedKeyResultId: strategicDecisions.linkedKeyResultId,
      linkedInitiativeId: strategicDecisions.linkedInitiativeId,
      context: strategicDecisions.context,
      tags: strategicDecisions.tags,
      decidedAt: strategicDecisions.decidedAt,
      createdAt: strategicDecisions.createdAt,
      updatedAt: strategicDecisions.updatedAt,
      decidedByName: users.fullName,
    })
    .from(strategicDecisions)
    .leftJoin(users, eq(strategicDecisions.decidedByUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(strategicDecisions.createdAt))
    .limit(filters?.limit ?? 50)
    .offset(filters?.offset ?? 0);
}

export async function countWorkspaceDecisions(
  workspaceId: string,
  filters?: { status?: string; planId?: string; roomId?: string; impact?: string }
): Promise<number> {
  const conditions = [eq(strategicDecisions.workspaceId, workspaceId)];
  if (filters?.status) conditions.push(eq(strategicDecisions.status, filters.status as any));
  if (filters?.planId) conditions.push(eq(strategicDecisions.planId, filters.planId));
  if (filters?.roomId) conditions.push(eq(strategicDecisions.roomId, filters.roomId));
  if (filters?.impact) conditions.push(eq(strategicDecisions.impact, filters.impact as any));
  const [row] = await db
    .select({ total: count() })
    .from(strategicDecisions)
    .where(and(...conditions));
  return row?.total ?? 0;
}

export async function getPlanDecisions(planId: string) {
  return db
    .select({
      id: strategicDecisions.id,
      workspaceId: strategicDecisions.workspaceId,
      roomId: strategicDecisions.roomId,
      planId: strategicDecisions.planId,
      title: strategicDecisions.title,
      description: strategicDecisions.description,
      rationale: strategicDecisions.rationale,
      status: strategicDecisions.status,
      impact: strategicDecisions.impact,
      decidedByUserId: strategicDecisions.decidedByUserId,
      tags: strategicDecisions.tags,
      decidedAt: strategicDecisions.decidedAt,
      createdAt: strategicDecisions.createdAt,
      decidedByName: users.fullName,
    })
    .from(strategicDecisions)
    .leftJoin(users, eq(strategicDecisions.decidedByUserId, users.id))
    .where(eq(strategicDecisions.planId, planId))
    .orderBy(desc(strategicDecisions.createdAt));
}

async function updateStrategicDecision(
  decisionId: string,
  updates: Partial<Pick<StrategicDecision, "title" | "description" | "rationale" | "status" | "impact" | "tags" | "decidedAt" | "linkedObjectiveId" | "linkedKeyResultId" | "linkedInitiativeId">>
) {
  const [decision] = await db
    .update(strategicDecisions)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(strategicDecisions.id, decisionId))
    .returning();
  return decision;
}

/**
 * Most recent strategy events scoped to a team, with optional joined user info.
 * Returns rows ordered by createdAt DESC. Defaults to 8 rows.
 */
export async function listStrategyEventsByTeam(
  workspaceId: string,
  teamId: string,
  limit: number = 8
): Promise<
  Array<{
    id: string;
    eventType: string;
    entityType: string | null;
    entityId: string | null;
    payload: unknown;
    createdAt: Date;
    userId: string | null;
    userFullName: string | null;
    userAvatarUrl: string | null;
  }>
> {
  const rows = await db
    .select({
      id: strategyEvents.id,
      eventType: strategyEvents.eventType,
      entityType: strategyEvents.entityType,
      entityId: strategyEvents.entityId,
      payload: strategyEvents.payload,
      createdAt: strategyEvents.createdAt,
      userId: strategyEvents.userId,
      userFullName: users.fullName,
      userAvatarUrl: users.avatarUrl,
    })
    .from(strategyEvents)
    .leftJoin(users, eq(users.id, strategyEvents.userId))
    .where(
      and(
        eq(strategyEvents.workspaceId, workspaceId),
        eq(strategyEvents.teamId, teamId)
      )
    )
    .orderBy(desc(strategyEvents.createdAt))
    .limit(limit);

  return rows;
}

// ============================================================================
// ACTIVATION HELPERS
// ============================================================================

/**
 * Returns 1 if the workspace has at least one check-in recorded, otherwise 0.
 * Used by the activation endpoint to determine the "first check-in" milestone.
 */
export async function countWorkspaceCheckins(workspaceId: string): Promise<number> {
  const rows = await db
    .select({ id: krCheckins.id })
    .from(krCheckins)
    .innerJoin(keyResults, eq(krCheckins.keyResultId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId))
    .limit(1);
  return rows.length;
}

/**
 * Returns true if the workspace has connected at least one integration
 * (OAuth-based via the `integrations` table, or GitHub App via `githubInstallations`).
 */
export async function hasAnyIntegration(workspaceId: string): Promise<boolean> {
  const [intRows, ghRows] = await Promise.all([
    db.select({ id: integrations.id }).from(integrations).where(eq(integrations.workspaceId, workspaceId)).limit(1),
    db.select({ id: githubInstallations.id }).from(githubInstallations).where(eq(githubInstallations.workspaceId, workspaceId)).limit(1),
  ]);
  return intRows.length > 0 || ghRows.length > 0;
}

/**
 * People in the workspace (all roles); agent members (decision 0015) are not
 * teammates. The activation endpoint's "invite a teammate" milestone reads it.
 */
export async function countWorkspaceMembers(workspaceId: string): Promise<number> {
  return db.$count(
    db.select({ id: workspaceMembers.userId })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(users.kind, "person")))
      .as("people"),
  );
}

// ============================================================================
// PACE INSIGHTS HELPERS
// ============================================================================

/**
 * Returns non-dismissed Pace insights for a workspace, ordered by recency.
 * Used by the Pace Insights Feed card on the strategic dashboard.
 */
export async function listWorkspacePaceInsightsFeed(
  workspaceId: string,
  limit: number,
  offset = 0,
): Promise<typeof pulseInsights.$inferSelect[]> {
  return db
    .select()
    .from(pulseInsights)
    .where(and(eq(pulseInsights.workspaceId, workspaceId), eq(pulseInsights.isDismissed, false)))
    .orderBy(desc(pulseInsights.createdAt))
    .limit(limit)
    .offset(offset);
}

/**
 * Marks a Pace insight as dismissed (workspace-scoped — hides it for all members).
 * Returns true if the insight was found and updated, false if not found.
 */
export async function dismissPaceInsight(
  workspaceId: string,
  insightId: string,
): Promise<boolean> {
  const result = await db
    .update(pulseInsights)
    .set({ isDismissed: true })
    .where(and(eq(pulseInsights.id, insightId), eq(pulseInsights.workspaceId, workspaceId)))
    .returning({ id: pulseInsights.id });
  return result.length > 0;
}

/**
 * Returns the latest active (non-dismissed) Pace insight scoped to a specific
 * entity (e.g. initiative, key result), or null if none exists.
 *
 * Used by the InitiativeDetail v2 PaceSays block (Phase C-2b Task 7) to render
 * an entity-scoped insight inline on the page. Distinct from
 * `listWorkspacePaceInsightsFeed` which returns the workspace-wide feed for
 * the dashboard.
 */
export async function getLatestActivePaceInsightForEntity(opts: {
  workspaceId: string;
  entityType: string;
  entityId: string;
}): Promise<typeof pulseInsights.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(pulseInsights)
    .where(
      and(
        eq(pulseInsights.workspaceId, opts.workspaceId),
        eq(pulseInsights.relatedEntityType, opts.entityType),
        eq(pulseInsights.relatedEntityId, opts.entityId),
        eq(pulseInsights.isDismissed, false),
      ),
    )
    .orderBy(desc(pulseInsights.createdAt))
    .limit(1);
  return row ?? null;
}

// ============================================================================
// KR PREDICTIONS
// ============================================================================

export async function getWorkspaceKrPredictions(workspaceId: string): Promise<KrPrediction[]> {
  // Get latest prediction per KR using a subquery approach
  const all = await db
    .select()
    .from(krPredictions)
    .where(eq(krPredictions.workspaceId, workspaceId))
    .orderBy(desc(krPredictions.predictedAt));

  // De-duplicate: keep only the latest per keyResultId
  const seen = new Set<string>();
  return all.filter((p) => {
    if (seen.has(p.keyResultId)) return false;
    seen.add(p.keyResultId);
    return true;
  });
}

async function getPlanKrPredictions(planId: string): Promise<KrPrediction[]> {
  // Get KR IDs for this plan
  const planObjectives = await db
    .select({ id: objectives.id })
    .from(objectives)
    .where(eq(objectives.planId, planId));

  if (planObjectives.length === 0) return [];

  const objectiveIds = planObjectives.map((o) => o.id);
  const planKrs = await db
    .select({ id: keyResults.id })
    .from(keyResults)
    .where(inArray(keyResults.objectiveId, objectiveIds));

  if (planKrs.length === 0) return [];

  const krIds = planKrs.map((kr) => kr.id);
  const predictions = await db
    .select()
    .from(krPredictions)
    .where(inArray(krPredictions.keyResultId, krIds))
    .orderBy(desc(krPredictions.predictedAt));

  // De-duplicate: keep only the latest per keyResultId
  const seen = new Set<string>();
  return predictions.filter((p) => {
    if (seen.has(p.keyResultId)) return false;
    seen.add(p.keyResultId);
    return true;
  });
}

export async function createKrPredictions(
  predictions: Array<{
    workspaceId: string;
    keyResultId: string;
    achievementProbability: number;
    confidence: "high" | "medium" | "low";
    factors: unknown;
    recommendation: string | null;
    predictedFinalValue: string;
    predictedAt: Date;
  }>
): Promise<void> {
  if (predictions.length === 0) return;
  await db.insert(krPredictions).values(predictions);
}

export async function cleanupOldPredictions(daysOld: number = 90): Promise<number> {
  const cutoff = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
  const result = await db
    .delete(krPredictions)
    .where(lt(krPredictions.predictedAt, cutoff))
    .returning();
  return result.length;
}

// ============================================================================
// CAPACITY FORECASTS
// ============================================================================

export async function getLatestCapacityForecast(
  workspaceId: string,
  teamId?: string
): Promise<CapacityForecast | undefined> {
  const conditions = [eq(capacityForecasts.workspaceId, workspaceId)];
  if (teamId) {
    conditions.push(eq(capacityForecasts.teamId, teamId));
  } else {
    conditions.push(isNull(capacityForecasts.teamId));
  }
  const [forecast] = await db
    .select()
    .from(capacityForecasts)
    .where(and(...conditions))
    .orderBy(desc(capacityForecasts.computedAt))
    .limit(1);
  return forecast;
}

export async function getAllCapacityForecasts(workspaceId: string): Promise<CapacityForecast[]> {
  const all = await db
    .select()
    .from(capacityForecasts)
    .where(eq(capacityForecasts.workspaceId, workspaceId))
    .orderBy(desc(capacityForecasts.computedAt));

  // De-duplicate: keep latest per teamId (null = workspace-wide)
  const seen = new Set<string>();
  return all.filter((f) => {
    const key = f.teamId || "__workspace__";
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function createCapacityForecast(forecast: {
  workspaceId: string;
  teamId: string | null;
  forecastPeriodStart: string;
  forecastPeriodEnd: string;
  slackCapacityPercent: string | null;
  activeInitiativeLoad: number | null;
  predictedSlips: unknown;
  recommendations: unknown;
  data: unknown;
  computedAt: Date;
}): Promise<CapacityForecast> {
  const [result] = await db.insert(capacityForecasts).values(forecast).returning();
  return result;
}

// ============================================================================
// STRATEGY SIMULATIONS
// ============================================================================

export async function createStrategySimulation(
  sim: InsertStrategySimulation
): Promise<StrategySimulation> {
  const [result] = await db.insert(strategySimulations).values(sim).returning();
  return result;
}

export async function getStrategySimulation(id: string): Promise<StrategySimulation | undefined> {
  const [result] = await db
    .select()
    .from(strategySimulations)
    .where(eq(strategySimulations.id, id))
    .limit(1);
  return result;
}

export async function getUserSimulations(
  workspaceId: string,
  userId: string
): Promise<StrategySimulation[]> {
  return db
    .select()
    .from(strategySimulations)
    .where(
      and(
        eq(strategySimulations.workspaceId, workspaceId),
        eq(strategySimulations.userId, userId)
      )
    )
    .orderBy(desc(strategySimulations.createdAt))
    .limit(50);
}

export async function updateStrategySimulation(
  id: string,
  updates: Partial<Pick<StrategySimulation, "status" | "simulationResult" | "tokenCount" | "computedAt">>
): Promise<StrategySimulation | undefined> {
  const [result] = await db
    .update(strategySimulations)
    .set(updates)
    .where(eq(strategySimulations.id, id))
    .returning();
  return result;
}

// ============================================================================
// WORKSPACE API KEYS (Control Plane)
// ============================================================================

export async function createWorkspaceApiKey(
  data: InsertWorkspaceApiKey
): Promise<WorkspaceApiKey> {
  const [result] = await db.insert(workspaceApiKeys).values(data).returning();
  return result;
}

export async function getWorkspaceApiKeys(
  workspaceId: string
): Promise<Omit<WorkspaceApiKey, "keyHash" | "agentUserId">[]> {
  const rows = await db
    .select({
      id: workspaceApiKeys.id,
      workspaceId: workspaceApiKeys.workspaceId,
      name: workspaceApiKeys.name,
      keyPrefix: workspaceApiKeys.keyPrefix,
      lastUsedAt: workspaceApiKeys.lastUsedAt,
      expiresAt: workspaceApiKeys.expiresAt,
      createdByUserId: workspaceApiKeys.createdByUserId,
      revokedAt: workspaceApiKeys.revokedAt,
      revokedByUserId: workspaceApiKeys.revokedByUserId,
      createdAt: workspaceApiKeys.createdAt,
      updatedAt: workspaceApiKeys.updatedAt,
    })
    .from(workspaceApiKeys)
    // An agent member's key is managed with the agent (agent-members/storage.ts), not here.
    .where(and(eq(workspaceApiKeys.workspaceId, workspaceId), isNull(workspaceApiKeys.agentUserId)))
    .orderBy(desc(workspaceApiKeys.createdAt));
  return rows;
}

export async function getApiKeyByHash(
  keyHash: string
): Promise<WorkspaceApiKey | undefined> {
  const [result] = await db
    .select()
    .from(workspaceApiKeys)
    .where(eq(workspaceApiKeys.keyHash, keyHash))
    .limit(1);
  return result;
}

export async function updateApiKeyLastUsed(id: string): Promise<void> {
  await db
    .update(workspaceApiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(workspaceApiKeys.id, id));
}

export async function revokeApiKey(
  id: string,
  revokedByUserId: string
): Promise<WorkspaceApiKey | undefined> {
  const [result] = await db
    .update(workspaceApiKeys)
    .set({
      revokedAt: new Date(),
      revokedByUserId,
      updatedAt: new Date(),
    })
    .where(eq(workspaceApiKeys.id, id))
    .returning();
  return result;
}

// ============================================================================
// DRIFT RADAR
// ============================================================================

/**
 * List drift findings for a workspace, ranked by severity then drift score.
 * Excludes resolved/accepted findings by default. Snoozed findings hide until
 * their snoozedUntil timestamp passes.
 * When `teamId` is provided, only returns findings whose Key Result (the one
 * the finding is anchored on, or one its initiative links to) is in a plan
 * belonging to that team.
 */
export async function listDriftFindings(
  workspaceId: string,
  opts?: {
    includeResolved?: boolean;
    teamId?: string;
    severity?: "high" | "medium" | "low";
    entityType?: "initiative" | "objective" | "key_result";
    entityId?: string;
    limit?: number;
  }
) {
  const now = new Date();
  const includeResolved = opts?.includeResolved ?? false;

  // Phase 4 (D3): shared filter conditions applied to BOTH query branches below.
  // Both the team-joined `selectDistinct` branch and the plain `select` branch
  // must receive these, or callers (and Pace's get_drift_findings handler) will
  // see inconsistent results depending on whether teamId was passed.
  const extraConditions = [] as ReturnType<typeof eq>[];
  if (opts?.severity) {
    extraConditions.push(eq(driftFindings.severity, opts.severity));
  }
  if (opts?.entityType === "initiative" && opts?.entityId) {
    extraConditions.push(eq(driftFindings.initiativeId, opts.entityId));
  }
  if (opts?.entityType === "objective" && opts?.entityId) {
    extraConditions.push(eq(driftFindings.objectiveId, opts.entityId));
  }
  if (opts?.entityType === "key_result" && opts?.entityId) {
    extraConditions.push(eq(driftFindings.keyResultId, opts.entityId));
  }
  // Note: "plan" entity type is not directly indexable on drift_findings
  // (no plan_id column) and is intentionally not accepted by this helper.
  // "key_result" IS now a column (keyResultId) and is supported above.
  // To narrow to a plan, combine entityType="initiative"/"objective" with
  // the corresponding entityId, or use teamId-based scoping.

  // Base query — select drift findings for the workspace.
  // When teamId is provided, join through to plans and filter by plans.teamId.
  // A finding reaches its Key Result one of two ways: an initiative-anchored
  // finding through initiativeKrLinks, a KR-anchored one (initiativeId null,
  // keyResultId set, whatever its signal type) through its own keyResultId.
  // DISTINCT because a single initiative may link to multiple KRs, which would
  // otherwise multiply the row count.
  let rows;
  if (opts?.teamId) {
    rows = await db
      .selectDistinct({
        id: driftFindings.id,
        workspaceId: driftFindings.workspaceId,
        initiativeId: driftFindings.initiativeId,
        objectiveId: driftFindings.objectiveId,
        keyResultId: driftFindings.keyResultId,
        signalType: driftFindings.signalType,
        driftScore: driftFindings.driftScore,
        severity: driftFindings.severity,
        signalBreakdown: driftFindings.signalBreakdown,
        signalAgreementCount: driftFindings.signalAgreementCount,
        claim: driftFindings.claim,
        evidence: driftFindings.evidence,
        suggestedAction: driftFindings.suggestedAction,
        status: driftFindings.status,
        snoozedUntil: driftFindings.snoozedUntil,
        periodStart: driftFindings.periodStart,
        periodEnd: driftFindings.periodEnd,
        computedAt: driftFindings.computedAt,
        createdAt: driftFindings.createdAt,
        updatedAt: driftFindings.updatedAt,
      })
      .from(driftFindings)
      .leftJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, driftFindings.initiativeId))
      .innerJoin(
        keyResults,
        or(
          eq(keyResults.id, initiativeKrLinks.keyResultId),
          and(isNull(driftFindings.initiativeId), eq(keyResults.id, driftFindings.keyResultId))
        )
      )
      .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
      .innerJoin(plans, eq(plans.id, objectives.planId))
      .where(
        and(
          eq(driftFindings.workspaceId, workspaceId),
          eq(plans.workspaceId, workspaceId),
          eq(plans.teamId, opts.teamId),
          ...extraConditions
        )
      )
      .orderBy(
        desc(driftFindings.severity),
        desc(driftFindings.driftScore),
        desc(driftFindings.computedAt)
      );
  } else {
    rows = await db
      .select()
      .from(driftFindings)
      .where(and(eq(driftFindings.workspaceId, workspaceId), ...extraConditions))
      .orderBy(
        desc(driftFindings.severity),
        desc(driftFindings.driftScore),
        desc(driftFindings.computedAt)
      );
  }

  // Deduplicate: keep only the most recent finding per entity.
  // Key precedence: initiativeId (composite findings) → keyResultId + signalType (KR-anchored findings) → id (fallback).
  // This ensures two CS rows for the same KR collapse to one, matching per-initiative behavior,
  // while a customer_signal and a source_conflict finding on one KR both stay.
  const latestByInitiative = new Map<string, (typeof rows)[number]>();
  for (const f of rows) {
    const key = f.initiativeId ?? (f.keyResultId ? `${f.keyResultId}:${f.signalType}` : f.id);
    if (!latestByInitiative.has(key)) {
      latestByInitiative.set(key, f);
    }
  }

  // Phase 4 (D3): apply limit AFTER the post-query dedup, not in SQL. SQL LIMIT
  // would interact badly with the dedup — N raw rows can collapse to <N distinct
  // initiatives, and we want the caller's `limit` to bound the deduped output,
  // not the raw row count.
  const deduped = Array.from(latestByInitiative.values()).filter((f) => {
    if (!includeResolved && (f.status === "resolved" || f.status === "accepted")) return false;
    if (f.status === "snoozed" && f.snoozedUntil && new Date(f.snoozedUntil) > now) return false;
    return true;
  });
  if (opts?.limit !== undefined && opts.limit >= 0) {
    return deduped.slice(0, opts.limit);
  }
  return deduped;
}

export async function getDriftFindingById(id: string, workspaceId: string) {
  const [row] = await db
    .select()
    .from(driftFindings)
    .where(and(eq(driftFindings.id, id), eq(driftFindings.workspaceId, workspaceId)))
    .limit(1);
  return row;
}

/**
 * Get the latest active drift finding for one initiative, or undefined.
 *
 * "Active" = status in ('new', 'acknowledged', 'snoozed') matching the
 * client-side isActiveDriftFinding predicate. Resolved/accepted findings
 * are excluded — they're a deliberate user action and the UI shouldn't
 * surface them as ongoing drift. Snoozed rows are returned because the
 * detail page should still show that drift exists; consumers can decide
 * how to render the snoozed state.
 *
 * Ordered by computedAt desc so callers always see the most recent one.
 */
export async function getActiveDriftFindingByInitiative(
  initiativeId: string,
  workspaceId: string,
) {
  const rows = await db
    .select()
    .from(driftFindings)
    .where(
      and(
        eq(driftFindings.initiativeId, initiativeId),
        eq(driftFindings.workspaceId, workspaceId),
        inArray(driftFindings.status, ["new", "acknowledged", "snoozed"]),
      ),
    )
    .orderBy(desc(driftFindings.computedAt))
    .limit(1);
  return rows[0];
}

export async function snoozeDriftFinding(id: string, workspaceId: string, until: Date) {
  const [row] = await db
    .update(driftFindings)
    .set({ status: "snoozed", snoozedUntil: until, updatedAt: new Date() })
    .where(and(eq(driftFindings.id, id), eq(driftFindings.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function setDriftFindingStatus(
  id: string,
  workspaceId: string,
  status: "acknowledged" | "resolved" | "accepted"
) {
  const [row] = await db
    .update(driftFindings)
    .set({ status, snoozedUntil: null, updatedAt: new Date() })
    .where(and(eq(driftFindings.id, id), eq(driftFindings.workspaceId, workspaceId)))
    .returning();
  return row;
}

// ============================================================================
// GITHUB APP INTEGRATION
// ============================================================================

export async function getGithubInstallationByWorkspace(workspaceId: string) {
  const [row] = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.workspaceId, workspaceId))
    .limit(1);
  return row;
}

export async function getGithubInstallationByInstallationId(installationId: string) {
  const [row] = await db
    .select()
    .from(githubInstallations)
    .where(and(eq(githubInstallations.installationId, installationId),
      sql`exists (select 1 from workspaces w where w.id = ${githubInstallations.workspaceId}
        and not ${sql.raw(lockedWorkspaceSql("w"))})`))
    .limit(1);
  return row;
}

export async function upsertGithubInstallation(data: {
  workspaceId: string;
  installationId: string;
  accountLogin: string;
  accountType: string;
  installedByUserId?: string;
}) {
  const [existing] = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.installationId, data.installationId))
    .limit(1);

  if (existing) {
    // C7 (code-review 2026-07-07): installation ids are small sequential
    // integers and the install callback cannot prove the caller performed
    // the install, so an installation already bound to ANOTHER workspace is
    // never re-bound. Return undefined; the row stays exactly as it was.
    if (existing.workspaceId !== data.workspaceId) return undefined;
    const [updated] = await db
      .update(githubInstallations)
      .set({
        accountLogin: data.accountLogin,
        accountType: data.accountType,
        updatedAt: new Date(),
      })
      .where(eq(githubInstallations.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(githubInstallations)
    .values({
      workspaceId: data.workspaceId,
      installationId: data.installationId,
      accountLogin: data.accountLogin,
      accountType: data.accountType,
      installedByUserId: data.installedByUserId,
    })
    .returning();
  return created;
}

export async function deleteGithubInstallation(installationId: string) {
  await db
    .delete(githubInstallations)
    .where(eq(githubInstallations.installationId, installationId));
}

export async function getActiveMappingsForInitiative(initiativeId: string) {
  return db
    .select()
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.initiativeId, initiativeId),
        eq(initiativeGithubMappings.status, "active")
      )
    );
}

/**
 * Returns ALL GitHub mappings for an initiative regardless of status
 * (proposed | active | rejected). Used by get_initiative_github_activity, which
 * must surface proposed mappings as unconfirmed candidates (§15 Q2) while still
 * excluding rejected ones at the handler layer. Distinct from
 * getActiveMappingsForInitiative, which filters to status = "active".
 */
export async function getMappingsForInitiative(initiativeId: string) {
  return db
    .select()
    .from(initiativeGithubMappings)
    .where(eq(initiativeGithubMappings.initiativeId, initiativeId));
}

export async function listActiveMappingsForWorkspace(workspaceId: string) {
  return db
    .select()
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.workspaceId, workspaceId),
        eq(initiativeGithubMappings.status, "active")
      )
    );
}

export async function listProposedMappingsForWorkspace(workspaceId: string) {
  // Join with initiatives so the Pace Suggestions UI can show the target
  // initiative's title and status on each card without a second round-trip.
  const rows = await db
    .select({
      mapping: initiativeGithubMappings,
      initiativeTitle: initiatives.title,
      initiativeStatus: initiatives.status,
    })
    .from(initiativeGithubMappings)
    .leftJoin(initiatives, eq(initiatives.id, initiativeGithubMappings.initiativeId))
    .where(
      and(
        eq(initiativeGithubMappings.workspaceId, workspaceId),
        eq(initiativeGithubMappings.status, "proposed")
      )
    )
    .orderBy(desc(initiativeGithubMappings.confidence), desc(initiativeGithubMappings.createdAt));

  return rows.map((r) => ({
    ...r.mapping,
    initiativeTitle: r.initiativeTitle,
    initiativeStatus: r.initiativeStatus,
  }));
}

export async function createMapping(data: {
  initiativeId: string;
  workspaceId: string;
  installationId: string;
  repoFullName: string;
  branchPattern?: string | null;
  mappingSource: "manual" | "ai_inferred";
  status: "proposed" | "active";
  confidence?: number | null;
  proposedByUserId?: string | null;
  acceptedByUserId?: string | null;
  sampleEvidence?: unknown;
}) {
  const [row] = await db
    .insert(initiativeGithubMappings)
    .values({
      initiativeId: data.initiativeId,
      workspaceId: data.workspaceId,
      installationId: data.installationId,
      repoFullName: data.repoFullName,
      branchPattern: data.branchPattern ?? null,
      mappingSource: data.mappingSource,
      status: data.status,
      confidence: data.confidence != null ? String(data.confidence) : null,
      proposedByUserId: data.proposedByUserId ?? null,
      acceptedByUserId: data.acceptedByUserId ?? null,
      sampleEvidence: data.sampleEvidence ?? [],
    })
    .returning();
  return row;
}

export async function setMappingStatus(
  id: string,
  workspaceId: string,
  status: "active" | "rejected",
  acceptedByUserId?: string
) {
  const [row] = await db
    .update(initiativeGithubMappings)
    .set({
      status,
      acceptedByUserId: acceptedByUserId ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(initiativeGithubMappings.id, id),
        eq(initiativeGithubMappings.workspaceId, workspaceId)
      )
    )
    .returning();
  return row;
}

export async function deleteMapping(id: string, workspaceId: string) {
  await db
    .delete(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.id, id),
        eq(initiativeGithubMappings.workspaceId, workspaceId)
      )
    );
}

// ============================================================================
// Initiative Dependencies
// ============================================================================

export async function getWorkspaceInitiativeDependencies(workspaceId: string) {
  return db
    .select()
    .from(initiativeDependencies)
    .where(eq(initiativeDependencies.workspaceId, workspaceId));
}

export async function createInitiativeDependency(
  workspaceId: string,
  fromInitiativeId: string,
  toInitiativeId: string,
  userId: string,
) {
  if (fromInitiativeId === toInitiativeId) {
    throw new Error("An initiative cannot depend on itself");
  }

  // Fetch all existing deps for the workspace so wouldCreateCycle can run BFS.
  // The alias names match the Edge type expected by the shared util.
  const allDeps = await db
    .select({
      fromInitiativeId: initiativeDependencies.fromInitiativeId,
      toInitiativeId: initiativeDependencies.toInitiativeId,
    })
    .from(initiativeDependencies)
    .where(eq(initiativeDependencies.workspaceId, workspaceId));

  if (wouldCreateCycle(allDeps, fromInitiativeId, toInitiativeId)) {
    throw new Error("This would create a circular dependency");
  }

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(initiativeDependencies)
      .values({ workspaceId, fromInitiativeId, toInitiativeId })
      .returning();
    await logDependency(tx, row, userId, "added");
    return row;
  });
}

async function logDependency(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  edge: typeof initiativeDependencies.$inferSelect,
  userId: string,
  change: "added" | "removed",
) {
  const [blocker] = await tx
    .select({ title: initiatives.title })
    .from(initiatives)
    .where(and(eq(initiatives.workspaceId, edge.workspaceId), eq(initiatives.id, edge.fromInitiativeId)));
  await tx
    .insert(auditLogs)
    .values({
      workspaceId: edge.workspaceId,
      userId,
      entityType: "initiative",
      entityId: edge.toInitiativeId,
      action: "initiative.dependency_" + change,
      metadata: { blocker: blocker?.title },
    });
}

export async function deleteInitiativeDependency(id: string, workspaceId: string, userId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(initiativeDependencies)
      .where(and(eq(initiativeDependencies.id, id), eq(initiativeDependencies.workspaceId, workspaceId)))
      .returning();
    if (row) await logDependency(tx, row, userId, "removed");
  });
}

// ============================================================================
// FOR-YOU RAIL — PHASE 3b STORAGE HELPERS
// ============================================================================

// Cadence constant (plans have no checkinCadenceDays column — use a fixed default).
const DEFAULT_CADENCE_DAYS = 7;

/**
 * Returns all active-plan KRs owned by `userId` in the workspace, together
 * with the plan's start date and the timestamp of the most recent check-in
 * (null when no check-in has ever been posted). Used by the "overdue check-ins"
 * and "check-ins due soon" slots of the For-You rail.
 */
export async function listUserOwnedKRsWithCadence(
  workspaceId: string,
  userId: string,
): Promise<Array<{
  id: string;
  title: string;
  planId: string;
  planName: string;
  planStartDate: Date;
  planCreatedAt: Date;
  cadenceDays: number;
  lastCheckinAt: Date | null;
}>> {
  const rows = await db
    .select({
      id: keyResults.id,
      title: keyResults.title,
      planId: plans.id,
      planName: plans.name,
      planStartDate: plans.timePeriodStart,
      planCreatedAt: plans.createdAt,
      lastCheckinAt: sql<Date | null>`max(${krCheckins.createdAt})`.as(
        "last_checkin_at",
      ),
    })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .leftJoin(krCheckins, eq(krCheckins.keyResultId, keyResults.id))
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        eq(keyResults.ownerId, userId),
        eq(plans.status, "active"),
      ),
    )
    .groupBy(keyResults.id, plans.id);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    planId: r.planId,
    planName: r.planName,
    planStartDate: r.planStartDate ? new Date(r.planStartDate as any) : new Date(),
    planCreatedAt: r.planCreatedAt ? new Date(r.planCreatedAt as any) : new Date(),
    cadenceDays: DEFAULT_CADENCE_DAYS,
    lastCheckinAt: r.lastCheckinAt ? new Date(r.lastCheckinAt as any) : null,
  }));
}

/**
 * Returns active (not_started | in_progress | blocked) initiatives owned by
 * `userId`, ordered by blocked-first then most-recently-updated.
 *
 * The LEFT JOIN chain through initiativeKrLinks → KRs → objectives → plans
 * can produce duplicate rows when an initiative links to multiple KRs.
 * We deduplicate post-query, keeping the first team encountered per initiative.
 */
export async function listUserOwnedActiveInitiatives(
  workspaceId: string,
  userId: string,
  limit: number = 5,
): Promise<Array<{
  id: string;
  title: string;
  status: "not_started" | "in_progress" | "blocked";
  teamId: string | null;
  teamColor: string | null;
  updatedAt: Date;
}>> {
  const rows = await db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      status: initiatives.status,
      teamId: teams.id,
      teamColor: teams.color,
      updatedAt: initiatives.updatedAt,
    })
    .from(initiatives)
    .leftJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
    .leftJoin(keyResults, eq(initiativeKrLinks.keyResultId, keyResults.id))
    .leftJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .leftJoin(plans, eq(objectives.planId, plans.id))
    .leftJoin(teams, eq(plans.teamId, teams.id))
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        eq(initiatives.ownerId, userId),
        inArray(initiatives.status, ["not_started", "in_progress", "blocked"]),
      ),
    )
    .orderBy(
      sql`CASE ${initiatives.status}
        WHEN 'blocked' THEN 0
        WHEN 'in_progress' THEN 1
        WHEN 'not_started' THEN 2
        ELSE 3
      END`,
      desc(initiatives.updatedAt),
    )
    // Fetch more than needed to account for duplicates before dedup
    .limit(limit * 10);

  // Dedup: keep the first row per initiative id (preserves sort order)
  const seen = new Set<string>();
  const deduped: typeof rows = [];
  for (const row of rows) {
    if (!seen.has(row.id)) {
      seen.add(row.id);
      deduped.push(row);
      if (deduped.length >= limit) break;
    }
  }
  return deduped as any;
}

/**
 * Returns unexpired proposed agent actions for a workspace, with enough
 * context for the aggregator to derive each action's team (via correlated
 * subquery through either the linked initiative or linked KR → plan.team_id)
 * and then filter with `canApproveAction`.
 *
 * Team resolution in the aggregator: `teamId = initiativeTeamId ?? krTeamId ?? null`
 */
export async function listPendingApprovalsForUser(
  workspaceId: string,
  limit: number = 20,
): Promise<Array<{
  id: string;
  actionType: string;
  linkedInitiativeId: string | null;
  linkedKeyResultId: string | null;
  initiativeTeamId: string | null;
  krTeamId: string | null;
  proposerId: string;
  proposerName: string | null;
  source: string | null;
  observation: string | null;
  expiresAt: Date;
  createdAt: Date;
}>> {
  const rows = await db
    .select({
      id: agentActions.id,
      actionType: agentActions.actionType,
      linkedInitiativeId: agentActions.linkedInitiativeId,
      linkedKeyResultId: agentActions.linkedKeyResultId,
      // Team via initiative path: action → initiative → initiativeKrLinks → KR → objective → plan.team_id
      initiativeTeamId:
        sql<string | null>`(
          SELECT p.team_id FROM plans p
          INNER JOIN objectives o ON o.plan_id = p.id
          INNER JOIN key_results kr ON kr.objective_id = o.id
          INNER JOIN initiative_kr_links ikl ON ikl.key_result_id = kr.id
          WHERE ikl.initiative_id = ${agentActions.linkedInitiativeId}
          LIMIT 1
        )`.as("initiative_team_id"),
      // Team via KR path: action → KR → objective → plan.team_id
      krTeamId:
        sql<string | null>`(
          SELECT p.team_id FROM plans p
          INNER JOIN objectives o ON o.plan_id = p.id
          INNER JOIN key_results kr ON kr.objective_id = o.id
          WHERE kr.id = ${agentActions.linkedKeyResultId}
          LIMIT 1
        )`.as("kr_team_id"),
      proposerId: agentActions.initiatedByUserId,
      proposerName: users.fullName,
      // F3 17A: nightly cards are owner-only in canApproveAction.
      source: sql<string | null>`${agentActions.actionPayload}->>'source'`.as("source"),
      // F3 3A: the team rail shows a nightly card's observation as its title.
      observation: sql<string | null>`${agentActions.actionPayload}->>'observation'`.as("observation"),
      expiresAt: agentActions.expiresAt,
      createdAt: agentActions.proposedAt,
    })
    .from(agentActions)
    .leftJoin(users, eq(agentActions.initiatedByUserId, users.id))
    .where(
      and(
        eq(agentActions.workspaceId, workspaceId),
        eq(agentActions.status, "proposed"),
        sql`${agentActions.expiresAt} > now()`,
      ),
    )
    .orderBy(agentActions.expiresAt)
    .limit(limit);
  return rows as any;
}

/**
 * Returns unread mention notifications for `userId` in the workspace,
 * ordered newest-first. Used by the "@mentions" slot of the For-You rail.
 *
 * Schema verification (notifications table):
 *   workspaceId ✓  userId ✓  type ✓ (notificationTypeEnum includes "mention")
 *   isRead ✓  title ✓  message ✓  relatedEntityType ✓  relatedEntityId ✓
 */
export async function listUnreadMentionsForUser(
  userId: string,
  workspaceId: string,
  limit: number = 5,
): Promise<Array<{
  id: string;
  title: string;
  message: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: Date;
}>> {
  return db
    .select({
      id: notifications.id,
      title: notifications.title,
      message: notifications.message,
      relatedEntityType: notifications.relatedEntityType,
      relatedEntityId: notifications.relatedEntityId,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.workspaceId, workspaceId),
        eq(notifications.type, "mention"),
        eq(notifications.isRead, false),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

/**
 * Returns undismissed Pace insights that are directly relevant to `userId`
 * — either scoped to a KR the user owns, or to an initiative the user owns.
 * Results from both branches are merged and sorted newest-first.
 *
 * Schema notes:
 *   - pulseInsights.relatedEntityType stores plain strings like "key_result"
 *     and "initiative" (varchar, not an enum). String values confirmed in
 *     monitoring.ts usage.
 *   - insightSeverityEnum values are "low" | "medium" | "high" (no "critical").
 *     Return type uses the actual enum values.
 *   - isDismissed ✓  relatedEntityType ✓  relatedEntityId ✓
 */
export async function listUserRelevantInsights(
  workspaceId: string,
  userId: string,
  limit: number = 5,
): Promise<Array<{
  id: string;
  title: string;
  severity: "low" | "medium" | "high";
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: Date;
}>> {
  const krOwned = db
    .select({
      id: pulseInsights.id,
      title: pulseInsights.title,
      severity: pulseInsights.severity,
      relatedEntityType: pulseInsights.relatedEntityType,
      relatedEntityId: pulseInsights.relatedEntityId,
      createdAt: pulseInsights.createdAt,
    })
    .from(pulseInsights)
    .innerJoin(keyResults, eq(keyResults.id, pulseInsights.relatedEntityId))
    .where(
      and(
        eq(pulseInsights.workspaceId, workspaceId),
        eq(pulseInsights.relatedEntityType, "key_result"),
        eq(pulseInsights.isDismissed, false),
        eq(keyResults.ownerId, userId),
      ),
    );

  const initOwned = db
    .select({
      id: pulseInsights.id,
      title: pulseInsights.title,
      severity: pulseInsights.severity,
      relatedEntityType: pulseInsights.relatedEntityType,
      relatedEntityId: pulseInsights.relatedEntityId,
      createdAt: pulseInsights.createdAt,
    })
    .from(pulseInsights)
    .innerJoin(initiatives, eq(initiatives.id, pulseInsights.relatedEntityId))
    .where(
      and(
        eq(pulseInsights.workspaceId, workspaceId),
        eq(pulseInsights.relatedEntityType, "initiative"),
        eq(pulseInsights.isDismissed, false),
        eq(initiatives.ownerId, userId),
      ),
    );

  const [a, b] = await Promise.all([krOwned, initOwned]);
  return [...a, ...b]
    .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
    .slice(0, limit) as any;
}

// ---------------------------------------------------------------------------
// Unmapped Commits
// ---------------------------------------------------------------------------

const UNMAPPED_LOOKBACK_DAYS = 14;

export interface UnmappedCommitsResult {
  items: CommitEvent[];
  hasInstallation: boolean;
  totalRecentCommits: number;
}

export async function listUnmappedCommits(
  workspaceId: string,
  limit: number,
): Promise<UnmappedCommitsResult> {
  // Bail early if no GitHub App installed for this workspace.
  const installs = await db
    .select({ id: githubInstallations.id })
    .from(githubInstallations)
    .where(eq(githubInstallations.workspaceId, workspaceId))
    .limit(1);
  if (installs.length === 0) {
    return { items: [], hasInstallation: false, totalRecentCommits: 0 };
  }

  // Load active mappings once.
  const activeMappingRows = await db
    .select({
      repo: initiativeGithubMappings.repoFullName,
      branchPattern: initiativeGithubMappings.branchPattern,
    })
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.workspaceId, workspaceId),
        eq(initiativeGithubMappings.status, "active"),
      ),
    );
  const mappings: MappingEntry[] = activeMappingRows.map((r) => ({
    repo: r.repo,
    branchPattern: r.branchPattern,
  }));

  // Load candidate commit events (last 14d), newest first, with prefetch.
  const since = new Date(Date.now() - UNMAPPED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const prefetch = Math.min(limit * 3, 60);
  const rawRows = await db
    .select({
      id: strategyEvents.id,
      payload: strategyEvents.payload,
      createdAt: strategyEvents.createdAt,
    })
    .from(strategyEvents)
    .where(
      and(
        eq(strategyEvents.workspaceId, workspaceId),
        eq(strategyEvents.entityType, "github_commit"),
        gte(strategyEvents.createdAt, since),
      ),
    )
    .orderBy(desc(strategyEvents.createdAt))
    .limit(prefetch);

  // Normalize rows to CommitEvent shape.
  const events: CommitEvent[] = rawRows.map((row) => {
    const p = (row.payload as Record<string, unknown>) || {};
    const msg = String(p.message ?? p.title ?? "(no message)");
    return {
      id: row.id,
      sha: (p.sha as string | undefined) ?? null,
      repo: String(p.repo ?? "unknown"),
      branch: (p.branch as string | undefined) ?? (p.headBranch as string | undefined) ?? null,
      message: msg.length > 200 ? msg.slice(0, 200) + "\u2026" : msg,
      authorLogin: (p.authorLogin as string | undefined) ?? (p.author as string | undefined) ?? null,
      authorAvatarUrl: (p.authorAvatarUrl as string | undefined) ?? null,
      commitUrl: (p.commitUrl as string | undefined) ?? (p.url as string | undefined) ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  });

  const unmapped = filterUnmappedCommits(events, mappings).slice(0, limit);

  return {
    items: unmapped,
    hasInstallation: true,
    totalRecentCommits: events.length,
  };
}

// =============================================================================
// Phase 2 Onboarding — Draft plan rehydration
// =============================================================================

import type {
  OnboardingDraftSummary,
  OnboardingDraftObjective,
  OnboardingDraftInitiative,
  OnboardingDraftKR,
} from "../shared/onboarding";
import { ONBOARDING_PLAN_NAMES } from "../shared/onboarding";

/**
 * Phase 2 — resolves the user's current draft plan + full subtree for the
 * onboarding success-screen rehydration path. Returns null when no draft exists.
 *
 * "Draft" is identified by `status='draft'` and one of the names a first plan
 * is drafted under (ONBOARDING_PLAN_NAMES: twelve months or three). KRs/initiatives are
 * scoped under the plan, so we don't need a separate "draft" flag on those
 * tables — they inherit visibility via plan-status filtering on dashboards.
 */
export async function getDraftOnboardingPlanForWorkspace(
  workspaceId: string,
): Promise<OnboardingDraftSummary | null> {
  // 1. Find the draft plan
  const planRows = await db
    .select({
      id: plans.id,
      name: plans.name,
      status: plans.status,
      timePeriodStart: plans.timePeriodStart,
      timePeriodEnd: plans.timePeriodEnd,
      createdAt: plans.createdAt,
      description: plans.description,
      teamId: plans.teamId,
    })
    .from(plans)
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        eq(plans.status, "draft"),
        inArray(plans.name, Object.values(ONBOARDING_PLAN_NAMES)),
      ),
    )
    .limit(1);

  if (planRows.length === 0) return null;
  const plan = planRows[0];

  // 2. Objectives
  const objectiveRows = await db
    .select({
      id: objectives.id,
      planId: objectives.planId,
      title: objectives.title,
      description: objectives.description,
      orderIndex: objectives.orderIndex,
    })
    .from(objectives)
    .where(eq(objectives.planId, plan.id))
    .orderBy(objectives.orderIndex);

  const objectiveIds = objectiveRows.map((o) => o.id);

  // 3. Key Results for those objectives
  const krRows: Array<{
    id: string;
    objectiveId: string;
    title: string;
    target: string | null;
    baseline: string | null;
    dataSource: string | null;
    unit: string | null;
    orderIndex: number | null;
  }> =
    objectiveIds.length === 0
      ? []
      : await db
          .select({
            id: keyResults.id,
            objectiveId: keyResults.objectiveId,
            title: keyResults.title,
            target: keyResults.target,
            baseline: keyResults.baseline,
            dataSource: keyResults.dataSource,
            unit: keyResults.unit,
            orderIndex: keyResults.orderIndex,
          })
          .from(keyResults)
          .where(inArray(keyResults.objectiveId, objectiveIds))
          .orderBy(keyResults.orderIndex);

  // 4. Initiatives — join initiativeKrLinks → keyResults → objectives so we
  // can return `linkedObjectiveTitle` without an extra round-trip on the client.
  const initiativeRows: Array<{ id: string; title: string; linkedObjectiveTitle: string }> =
    objectiveIds.length === 0
      ? []
      : await db
          .select({
            id: initiatives.id,
            title: initiatives.title,
            linkedObjectiveTitle: objectives.title,
          })
          .from(initiatives)
          .innerJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
          .innerJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
          .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
          .where(inArray(objectives.id, objectiveIds))
          .orderBy(initiatives.createdAt);

  const objectivesById = new Map<string, OnboardingDraftObjective>();
  for (const o of objectiveRows) {
    objectivesById.set(o.id, {
      id: o.id,
      title: o.title,
      description: o.description ?? "",
      orderIndex: o.orderIndex ?? 0,
      keyResults: [],
    });
  }
  for (const k of krRows) {
    const obj = objectivesById.get(k.objectiveId);
    if (!obj) continue;
    obj.keyResults.push({
      id: k.id,
      title: k.title,
      target: k.target ?? "0",
      // Null stays null: "no baseline yet", never a 0 nobody measured.
      baseline: k.baseline,
      // data_source is the tool key when a read set the baseline, else its "manual" default.
      baselineFrom: k.dataSource && k.dataSource !== "manual" ? k.dataSource : null,
      unit: k.unit ?? "",
      orderIndex: k.orderIndex ?? 0,
    });
  }

  const focusMatch = (plan.description ?? "").match(/Focus:\s*([^.]+?)(?:\.|$)/);
  const focusArea = focusMatch ? focusMatch[1].trim() : "Growth";

  // Derive teamScope: if the plan's team is not the workspace default team, expose its name.
  let teamScope: { teamName: string } | null = null;
  if (plan.teamId) {
    const teamRow = await db
      .select({ id: teams.id, name: teams.name, isDefault: teams.isDefault })
      .from(teams)
      .where(eq(teams.id, plan.teamId))
      .limit(1);
    const team = teamRow[0];
    if (team && !team.isDefault) {
      teamScope = { teamName: team.name };
    }
  }

  return {
    planId: plan.id,
    planName: plan.name,
    timePeriodStart: plan.timePeriodStart as unknown as string,
    timePeriodEnd: plan.timePeriodEnd as unknown as string,
    createdAt:
      plan.createdAt instanceof Date
        ? plan.createdAt.toISOString()
        : String(plan.createdAt),
    focusArea,
    insight: "", // populated by the success-screen consumer from generation response, not from DB
    objectives: Array.from(objectivesById.values()),
    initiatives: initiativeRows,
    teamScope,
  };
}

// ── Tracked metrics (value-feed config) ──────────────────────────────────────
// Single-statement helpers only — never wrap in a transaction (pool-contention rule).

export async function insertTrackedMetric(data: InsertTrackedMetric): Promise<TrackedMetric> {
  const [row] = await db.insert(trackedMetrics).values(data).returning();
  return row;
}

export async function getTrackedMetricsForWorkspace(
  workspaceId: string,
  opts: { status?: TrackedMetric["status"]; source?: string } = {},
): Promise<TrackedMetric[]> {
  const conds = [eq(trackedMetrics.workspaceId, workspaceId)];
  if (opts.status) conds.push(eq(trackedMetrics.status, opts.status));
  if (opts.source) conds.push(eq(trackedMetrics.source, opts.source));
  return db.select().from(trackedMetrics).where(and(...conds)).orderBy(desc(trackedMetrics.createdAt));
}

export async function getTrackedMetricById(workspaceId: string, id: string): Promise<TrackedMetric | undefined> {
  const [row] = await db.select().from(trackedMetrics)
    .where(and(eq(trackedMetrics.id, id), eq(trackedMetrics.workspaceId, workspaceId)));
  return row;
}

/** ER1 dedupe lookup: same workspace + source + canonical args hash = same config. */
export async function getTrackedMetricByArgsHash(
  workspaceId: string,
  source: string,
  actionArgsHash: string,
): Promise<TrackedMetric | undefined> {
  const [row] = await db.select().from(trackedMetrics)
    .where(and(
      eq(trackedMetrics.workspaceId, workspaceId),
      eq(trackedMetrics.source, source),
      eq(trackedMetrics.actionArgsHash, actionArgsHash),
    ))
    .limit(1);
  return row;
}

export async function countActiveTrackedMetrics(workspaceId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(trackedMetrics)
    .where(and(eq(trackedMetrics.workspaceId, workspaceId), eq(trackedMetrics.status, "active")));
  return Number(row?.n ?? 0);
}

export async function setTrackedMetricStatus(
  workspaceId: string,
  id: string,
  status: TrackedMetric["status"],
): Promise<TrackedMetric | undefined> {
  const [row] = await db.update(trackedMetrics)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(trackedMetrics.id, id), eq(trackedMetrics.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function updateTrackedMetricHealth(
  id: string,
  h: { lastStatus: "ok" | "failed"; lastError?: string | null; lastValue?: number | null },
): Promise<void> {
  await db.update(trackedMetrics)
    .set({
      lastRunAt: new Date(),
      lastStatus: h.lastStatus,
      lastError: h.lastError ?? null,
      lastValue: h.lastValue ?? null,
      updatedAt: new Date(),
    })
    .where(eq(trackedMetrics.id, id));
}

// ── Value-feed propose-pass dedup guards (served by agent_actions_linked_kr_idx) ──

export async function hasPendingAutoCheckinForKr(workspaceId: string, keyResultId: string): Promise<boolean> {
  const [row] = await db.select({ id: agentActions.id }).from(agentActions)
    .where(and(
      eq(agentActions.workspaceId, workspaceId),
      eq(agentActions.actionType, "auto_checkin"),
      eq(agentActions.status, "proposed"),
      eq(agentActions.linkedKeyResultId, keyResultId),
      gt(agentActions.expiresAt, new Date()),
    ))
    .limit(1);
  return !!row;
}

/**
 * Batched pending auto_checkin counts per linked KR (Tracked Metrics panel).
 * Same predicate as hasPendingAutoCheckinForKr, one query for N KRs; counts
 * reduced in JS (≤10 tracked metrics per workspace — cap in track_metric).
 */
export async function countPendingAutoCheckinsForKrs(
  workspaceId: string,
  keyResultIds: string[],
): Promise<Map<string, number>> {
  if (keyResultIds.length === 0) return new Map();
  const rows = await db.select({ krId: agentActions.linkedKeyResultId }).from(agentActions)
    .where(and(
      eq(agentActions.workspaceId, workspaceId),
      eq(agentActions.actionType, "auto_checkin"),
      eq(agentActions.status, "proposed"),
      inArray(agentActions.linkedKeyResultId, keyResultIds),
      gt(agentActions.expiresAt, new Date()),
    ));
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.krId) counts.set(r.krId, (counts.get(r.krId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Batched KR → { title, planId } lookup (Tracked Metrics panel KR deep-links).
 * Workspace-scoped via the plans join — mirrors makeCitationLookups (PR #90).
 */
export async function getKrTitlePlanByIds(
  workspaceId: string,
  keyResultIds: string[],
): Promise<
  Map<string, { title: string; planId: string; owner: { fullName: string; avatarUrl: string | null } | null }>
> {
  if (keyResultIds.length === 0) return new Map();
  const rows = await db
    .select({
      krId: keyResults.id,
      title: keyResults.title,
      planId: plans.id,
      ownerName: users.fullName,
      ownerAvatarUrl: users.avatarUrl,
    })
    .from(keyResults)
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .leftJoin(users, eq(users.id, keyResults.ownerId))
    .where(and(inArray(keyResults.id, keyResultIds), eq(plans.workspaceId, workspaceId)));
  return new Map(
    rows.map((r) => [
      r.krId,
      {
        title: r.title,
        planId: r.planId,
        owner: r.ownerName ? { fullName: r.ownerName, avatarUrl: r.ownerAvatarUrl } : null,
      },
    ]),
  );
}

/** Don't re-nag a declined value: same KR + same proposedValue rejected/expired in the window. */
export async function wasAutoCheckinValueDeclinedRecently(
  workspaceId: string,
  keyResultId: string,
  proposedValue: number,
  sinceDays = 7,
): Promise<boolean> {
  const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000);
  const [row] = await db.select({ id: agentActions.id }).from(agentActions)
    .where(and(
      eq(agentActions.workspaceId, workspaceId),
      eq(agentActions.actionType, "auto_checkin"),
      inArray(agentActions.status, ["rejected", "expired"]),
      eq(agentActions.linkedKeyResultId, keyResultId),
      gte(agentActions.createdAt, since),
      // Guard the ::numeric cast: jsonb_typeof never throws (null for missing keys),
      // so one malformed legacy payload can't crash the whole dedup query.
      sql`jsonb_typeof(action_payload->'currentValue') = 'number'`,
      sql`(action_payload->>'currentValue')::numeric = ${proposedValue}`,
    ))
    .limit(1);
  return !!row;
}

/**
 * ER10: count nightly value-feed proposals (conversationId IS NULL = nightly batch)
 * that are still proposed + unexpired. Used by Pace's context wrapper to surface
 * pending approvals conversationally. Cheap: hits the partial index on linked_kr_idx
 * + expires_idx.
 */
export async function countPendingValueFeedProposals(workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(agentActions)
    .where(
      and(
        eq(agentActions.workspaceId, workspaceId),
        eq(agentActions.actionType, "auto_checkin"),
        eq(agentActions.status, "proposed"),
        isNull(agentActions.conversationId),
        gt(agentActions.expiresAt, new Date()),
      ),
    );
  return Number(row?.n ?? 0);
}
