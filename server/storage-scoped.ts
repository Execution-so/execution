/**
 * Workspace-scoped data access.
 *
 * Every helper here takes `workspaceId` as a REQUIRED parameter and filters on
 * it in SQL. The unscoped equivalents in `storage.ts` look up by primary key
 * only, which made tenancy depend on each route remembering a guard - the
 * root cause behind C3-C6, H5-H8 and L42 in docs/code-review-2026-07-07.md.
 *
 * Zero-leakage rule: a row in another workspace is indistinguishable from a
 * missing one. These return `undefined`; callers return 404, never 403.
 *
 * `objectives` and `keyResults` have no workspaceId column, so they scope
 * through the parent plan:
 *     keyResults.objectiveId -> objectives.planId -> plans.workspaceId
 */
import { db } from "./db";
import {
  objectives,
  keyResults,
  plans,
  auditLogs,
  krRelationships,
  krPredictions,
  initiatives,
  initiativeKrLinks,
  teams,
  integrations,
  agentActions,
  strategyRooms,
  strategicDecisions,
  pulseInsights,
  users,
} from "@shared/schema";
import { and, count, desc, eq, ilike, inArray, or } from "drizzle-orm";
import type {
  KeyResult,
  Objective,
  KrRelationship,
  InsertKrRelationship,
  KrPrediction,
  Initiative,
  InsertInitiative,
  Plan,
  InsertPlan,
  Team,
  InsertTeam,
  StrategyRoom,
  StrategicDecision,
} from "@shared/schema";
import { logStrategyEvent } from "./lib/strategy-graph/event-logger";

export async function getKeyResultInWorkspace(
  id: string,
  workspaceId: string,
): Promise<KeyResult | undefined> {
  const rows = await db
    .select({ kr: keyResults })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(and(eq(keyResults.id, id), eq(plans.workspaceId, workspaceId)))
    .limit(1);
  return rows[0]?.kr;
}

/**
 * Key Results in the workspace whose title holds every word of `title` (case
 * aside, words under three letters skipped), shortest title first. Lets Pace
 * check a Key Result the user names when its list in the prompt is cut.
 */
export async function findKeyResultsByTitleInWorkspace(
  title: string,
  workspaceId: string,
  limit = 6,
): Promise<Array<{ id: string; title: string; planName: string }>> {
  // The constructor, not a literal: tsconfig sets no target, and tsc refuses the u flag in a literal.
  const words = title.toLowerCase().match(new RegExp("[\\p{L}\\p{N}]{3,}", "gu")) ?? [];
  if (words.length === 0) return [];
  const rows = await db
    .select({ id: keyResults.id, title: keyResults.title, planName: plans.name })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(and(eq(plans.workspaceId, workspaceId), ...words.map((w) => ilike(keyResults.title, `%${w}%`))))
    .limit(50);
  return rows.sort((a, b) => a.title.length - b.title.length).slice(0, limit);
}

export async function getObjectiveInWorkspace(
  id: string,
  workspaceId: string,
): Promise<Objective | undefined> {
  const rows = await db
    .select({ objective: objectives })
    .from(objectives)
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(and(eq(objectives.id, id), eq(plans.workspaceId, workspaceId)))
    .limit(1);
  return rows[0]?.objective;
}

/** Objective ids belonging to a workspace, as a subquery for atomic scoped writes. */
function objectiveIdsInWorkspace(workspaceId: string) {
  return db
    .select({ id: objectives.id })
    .from(objectives)
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId));
}

/** Key result ids belonging to a workspace, as a subquery for atomic scoped writes. */
function krIdsInWorkspace(workspaceId: string) {
  return db
    .select({ id: keyResults.id })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(plans.workspaceId, workspaceId));
}

export async function updateKeyResultInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<typeof keyResults.$inferInsert>,
): Promise<KeyResult | undefined> {
  // Zero-leakage read guard: also gives us the pre-update KR for the
  // okr_modified event payload (storage.ts:788-825 does the same read-first).
  const oldKr = await getKeyResultInWorkspace(id, workspaceId);
  if (!oldKr) return undefined;

  const [row] = await db
    .update(keyResults)
    .set({ ...data, updatedAt: new Date() })
    .where(
      and(
        eq(keyResults.id, id),
        inArray(keyResults.objectiveId, objectiveIdsInWorkspace(workspaceId)),
      ),
    )
    .returning();

  if (row) {
    const [ctx] = await db
      .select({ teamId: plans.teamId })
      .from(objectives)
      .innerJoin(plans, eq(objectives.planId, plans.id))
      .where(eq(objectives.id, row.objectiveId))
      .limit(1);

    logStrategyEvent({
      workspaceId,
      eventType: "okr_modified",
      entityType: "key_result",
      entityId: row.id,
      userId: row.ownerId,
      teamId: ctx?.teamId ?? undefined,
      source: "manual",
      payload: {
        title: row.title,
        changes: Object.keys(data),
        oldStatus: oldKr.status,
        newStatus: row.status,
        oldValue: oldKr.currentValue,
        newValue: row.currentValue,
      },
    });
  }

  return row;
}

export async function deleteKeyResultInWorkspace(
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(keyResults)
    .where(
      and(
        eq(keyResults.id, id),
        inArray(keyResults.objectiveId, objectiveIdsInWorkspace(workspaceId)),
      ),
    )
    .returning({ id: keyResults.id });
  return rows.length > 0;
}

export async function updateObjectiveInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<typeof objectives.$inferInsert>,
): Promise<Objective | undefined> {
  const [row] = await db
    .update(objectives)
    .set({ ...data, updatedAt: new Date() })
    .where(
      and(
        eq(objectives.id, id),
        inArray(
          objectives.planId,
          db.select({ id: plans.id }).from(plans).where(eq(plans.workspaceId, workspaceId)),
        ),
      ),
    )
    .returning();
  return row;
}

export async function deleteObjectiveInWorkspace(
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(objectives)
    .where(
      and(
        eq(objectives.id, id),
        inArray(
          objectives.planId,
          db.select({ id: plans.id }).from(plans).where(eq(plans.workspaceId, workspaceId)),
        ),
      ),
    )
    .returning({ id: objectives.id });
  return rows.length > 0;
}

/**
 * krRelationships has no workspaceId column - it's scoped through the KR join
 * path (see krIdsInWorkspace above). Either end owned by the caller lets a
 * victim remove an edge injected against them.
 */
export async function deleteKrRelationshipInWorkspace(
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(krRelationships)
    .where(
      and(
        eq(krRelationships.id, id),
        or(
          inArray(krRelationships.krId, krIdsInWorkspace(workspaceId)),
          inArray(krRelationships.relatedKrId, krIdsInWorkspace(workspaceId)),
        ),
      ),
    )
    .returning({ id: krRelationships.id });
  return rows.length > 0;
}

/**
 * Zero-leakage read for get_kr_details: only edges whose BOTH ends resolve
 * inside the caller's workspace. An edge injected against a foreign KR (before
 * createKrRelationshipInWorkspace existed) must not surface that KR's id.
 */
export async function getKrRelationshipsInWorkspace(
  krId: string,
  workspaceId: string,
): Promise<KrRelationship[]> {
  return db
    .select()
    .from(krRelationships)
    .where(
      and(
        or(eq(krRelationships.krId, krId), eq(krRelationships.relatedKrId, krId)),
        inArray(krRelationships.krId, krIdsInWorkspace(workspaceId)),
        inArray(krRelationships.relatedKrId, krIdsInWorkspace(workspaceId)),
      ),
    );
}

/**
 * Zero-leakage create: returns undefined unless BOTH ends of the relationship
 * resolve inside the caller's workspace. The self-reference (krId ===
 * relatedKrId) 400 is the route's job, not this function's.
 */
export async function createKrRelationshipInWorkspace(
  workspaceId: string,
  data: InsertKrRelationship,
): Promise<KrRelationship | undefined> {
  const [childKr, parentKr] = await Promise.all([
    getKeyResultInWorkspace(data.krId, workspaceId),
    getKeyResultInWorkspace(data.relatedKrId, workspaceId),
  ]);
  if (!childKr || !parentKr) return undefined;

  const [rel] = await db.insert(krRelationships).values(data).returning();

  // Same alignment_created event storage.createKrRelationship emits
  // (server/storage.ts:3417-3440), mirrored here with the known workspaceId
  // instead of re-deriving it from the row.
  const [ctx] = await db
    .select({ teamId: plans.teamId })
    .from(objectives)
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(eq(objectives.id, childKr.objectiveId))
    .limit(1);

  logStrategyEvent({
    workspaceId,
    eventType: "alignment_created",
    entityType: "kr_relationship",
    entityId: rel.id,
    teamId: ctx?.teamId ?? undefined,
    source: "manual",
    payload: { krId: data.krId, relatedKrId: data.relatedKrId, type: data.relationshipType },
  });

  return rel;
}

/**
 * True when both Key Results are in this workspace and sit in different plans:
 * a link between them would cross plans. A Key Result that is missing or
 * in another workspace answers false, so the caller goes on to its own 404.
 */
export async function keyResultsSpanPlans(workspaceId: string, krId: unknown, relatedKrId: unknown): Promise<boolean> {
  if (typeof krId !== "string" || typeof relatedKrId !== "string") return false;
  const rows = await db
    .select({ planId: objectives.planId })
    .from(keyResults)
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .where(and(inArray(keyResults.id, [krId, relatedKrId]), eq(plans.workspaceId, workspaceId)));
  return rows.length === 2 && rows[0].planId !== rows[1].planId;
}

/**
 * krPredictions has its own workspaceId column, so scope directly. A KR in
 * another workspace answers exactly like a KR with no prediction (undefined).
 */
export async function getLatestKrPredictionInWorkspace(
  keyResultId: string,
  workspaceId: string,
): Promise<KrPrediction | undefined> {
  const [prediction] = await db
    .select()
    .from(krPredictions)
    .where(and(eq(krPredictions.keyResultId, keyResultId), eq(krPredictions.workspaceId, workspaceId)))
    .orderBy(desc(krPredictions.predictedAt))
    .limit(1);
  return prediction;
}

/**
 * krPredictions has its own workspaceId column, so scope directly.
 * Mirrors storage.getPlanKrPredictions's "latest per keyResultId" semantics
 * (order by predictedAt desc, keep only the first row seen per KR) - R17.
 */
export async function getPlanKrPredictionsInWorkspace(
  planId: string,
  workspaceId: string,
): Promise<KrPrediction[]> {
  const rows = await db
    .select({ prediction: krPredictions })
    .from(krPredictions)
    .innerJoin(keyResults, eq(krPredictions.keyResultId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .where(and(eq(objectives.planId, planId), eq(krPredictions.workspaceId, workspaceId)))
    .orderBy(desc(krPredictions.predictedAt));

  const seen = new Set<string>();
  return rows
    .map((r) => r.prediction)
    .filter((p) => {
      if (seen.has(p.keyResultId)) return false;
      seen.add(p.keyResultId);
      return true;
    });
}

/**
 * initiatives has a direct workspaceId column, so this is a one-line filter
 * (H5/H6: the initiative <-> KR link/unlink routes never scoped it).
 */
export async function getInitiativeInWorkspace(
  id: string,
  workspaceId: string,
): Promise<Initiative | undefined> {
  const rows = await db
    .select()
    .from(initiatives)
    .where(and(eq(initiatives.id, id), eq(initiatives.workspaceId, workspaceId)))
    .limit(1);
  return rows[0];
}

/**
 * initiativeKrLinks has no workspaceId column, so it scopes through the
 * initiative it belongs to. Used for the "must keep exactly one KR link"
 * guard on unlink (H6) and by tests in place of an unscoped reader.
 */
export async function getInitiativeKrLinksInWorkspace(
  initiativeId: string,
  workspaceId: string,
): Promise<(typeof initiativeKrLinks.$inferSelect)[]> {
  const rows = await db
    .select({ link: initiativeKrLinks })
    .from(initiativeKrLinks)
    .innerJoin(initiatives, eq(initiativeKrLinks.initiativeId, initiatives.id))
    .where(
      and(
        eq(initiativeKrLinks.initiativeId, initiativeId),
        eq(initiatives.workspaceId, workspaceId),
      ),
    );
  return rows.map((r) => r.link);
}

/**
 * The initiatives linked to one Key Result, newest first, at most `limit`.
 * The workspace filter is in the WHERE clause itself; the route still answers
 * 404 for a Key Result outside the workspace (getKeyResultInWorkspace), so an
 * empty list always means "nothing linked", never "not yours".
 */
export async function getInitiativesForKeyResultInWorkspace(
  keyResultId: string,
  workspaceId: string,
  limit: number,
) {
  return db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      status: initiatives.status,
      startDate: initiatives.startDate,
      endDate: initiatives.endDate,
    })
    .from(initiatives)
    .innerJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
    .where(
      and(
        eq(initiativeKrLinks.keyResultId, keyResultId),
        eq(initiatives.workspaceId, workspaceId),
      ),
    )
    .orderBy(desc(initiatives.createdAt), desc(initiatives.id))
    .limit(limit);
}

// ============================================================================
// Task 8a: direct-workspaceId tables (plans, initiatives, teams,
// integrations, agentActions, strategyRooms, strategicDecisions). Each of
// these tables has its own workspaceId column, so the scoping filter joins
// straight onto the write instead of walking through a parent chain.
// ============================================================================

export async function updatePlanInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<Omit<InsertPlan, "workspaceId">>,
): Promise<Plan | undefined> {
  const [plan] = await db
    .update(plans)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(plans.id, id), eq(plans.workspaceId, workspaceId)))
    .returning();

  // Mirrors storage.updatePlan's plan_completed / plan_archived side effect
  // (server/storage.ts:617-644), scoped with the caller's known workspaceId.
  if (plan && data.status) {
    const eventType =
      data.status === "completed"
        ? ("plan_completed" as const)
        : data.status === "archived"
          ? ("plan_archived" as const)
          : null;
    if (eventType) {
      logStrategyEvent({
        workspaceId,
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

/** Review L31: initiatives.team_id is NOT NULL ON DELETE RESTRICT, so a team that owns initiatives must be refused, not 500. */
export async function countTeamInitiativesInWorkspace(teamId: string, workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(initiatives)
    .where(and(eq(initiatives.teamId, teamId), eq(initiatives.workspaceId, workspaceId)));
  return row?.n ?? 0;
}

export async function deletePlanInWorkspace(id: string, workspaceId: string): Promise<boolean> {
  const rows = await db
    .delete(plans)
    .where(and(eq(plans.id, id), eq(plans.workspaceId, workspaceId)))
    .returning({ id: plans.id });
  return rows.length > 0;
}

/** Thrown by updateInitiativeInWorkspace when `expected` no longer matches the locked row. */
export class InitiativeChangedError extends Error {
  constructor() {
    super("changed");
  }
}

export interface InitiativeExpected {
  keyResultId?: string;
  teamId?: string;
  ownerId?: string;
  status?: string;
  progressPercentage?: number;
  startDate?: string;
  endDate?: string;
}

export async function updateInitiativeInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<Omit<InsertInitiative, "workspaceId">> & {
    externalLastSyncedAt?: Date;
    progressPercentage?: string;
  },
  opts?: { keyResultId?: string; expected?: InitiativeExpected; auditUserId?: string },
): Promise<(Initiative & { previousKeyResultId?: string }) | undefined> {
  let oldInit: Initiative | undefined;
  let init: Initiative | undefined;
  let previousKeyResultId: string | undefined;

  if (opts?.keyResultId || opts?.expected || opts?.auditUserId) {
    // R1/E7: lock the row so a second swap waits and `expected` is compared
    // against the state this write replaces. Everything commits or nothing.
    const result = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(initiatives)
        .where(and(eq(initiatives.id, id), eq(initiatives.workspaceId, workspaceId)))
        .for("update");
      if (!locked) return undefined;
      const [link] = await tx
        .select({ keyResultId: initiativeKrLinks.keyResultId })
        .from(initiativeKrLinks)
        .where(eq(initiativeKrLinks.initiativeId, id));
      const ex = opts.expected;
      if (ex) {
        const iso = (d: string | null) => (d ? String(d).slice(0, 10) : null);
        const differs =
          (ex.keyResultId !== undefined && ex.keyResultId !== link?.keyResultId) ||
          (ex.teamId !== undefined && ex.teamId !== locked.teamId) ||
          (ex.ownerId !== undefined && ex.ownerId !== locked.ownerId) ||
          (ex.status !== undefined && ex.status !== locked.status) ||
          (ex.progressPercentage !== undefined &&
            Number(ex.progressPercentage) !== Number(locked.progressPercentage)) ||
          (ex.startDate !== undefined && iso(ex.startDate) !== iso(locked.startDate)) ||
          (ex.endDate !== undefined && iso(ex.endDate) !== iso(locked.endDate));
        if (differs) throw new InitiativeChangedError();
      }
      const [row] = await tx
        .update(initiatives)
        .set({ ...data, updatedAt: new Date() } as any)
        .where(and(eq(initiatives.id, id), eq(initiatives.workspaceId, workspaceId)))
        .returning();
      if (opts.keyResultId) {
        await tx.delete(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, id));
        await tx
          .insert(initiativeKrLinks)
          .values({ initiativeId: id, keyResultId: opts.keyResultId });
      }
      if (opts.auditUserId) {
        const fields = ["title", "startDate", "endDate", "status", "progressPercentage", "ownerId", "teamId"] as const;
        const changes = fields
          .filter((k) => locked[k] !== row[k])
          .map((field) => ({ field, from: locked[field], to: row[field] }));
        await tx.insert(auditLogs).values({
          workspaceId,
          userId: opts.auditUserId,
          entityId: id,
          entityType: "initiative",
          action: "initiative_updated",
          metadata: { status: data.status, changes },
        });
      }
      return { locked, row, previous: link?.keyResultId };
    });
    if (!result) return undefined;
    oldInit = result.locked;
    init = result.row;
    previousKeyResultId = result.previous;
  } else {
    // Zero-leakage read guard, and gives us the pre-update status for the
    // event mapping below (storage.ts:1469-1494 does the same read-first).
    oldInit = data.status ? await getInitiativeInWorkspace(id, workspaceId) : undefined;
    if (data.status && !oldInit) return undefined;

    [init] = await db
      .update(initiatives)
      .set({ ...data, updatedAt: new Date() } as any)
      .where(and(eq(initiatives.id, id), eq(initiatives.workspaceId, workspaceId)))
      .returning();
  }

  if (init && data.status && oldInit && data.status !== oldInit.status) {
    const eventType =
      data.status === "blocked"
        ? ("initiative_blocked" as const)
        : data.status === "completed"
          ? ("initiative_completed" as const)
          : data.status === "cancelled"
            ? ("initiative_cancelled" as const)
            : data.status === "in_progress" && oldInit.status === "blocked"
              ? ("initiative_unblocked" as const)
              : null;
    if (eventType) {
      logStrategyEvent({
        workspaceId,
        eventType,
        entityType: "initiative",
        entityId: init.id,
        userId: init.ownerId,
        source: "manual",
        payload: { title: init.title, oldStatus: oldInit.status, newStatus: data.status },
      });
    }
  }

  return init && { ...init, previousKeyResultId };
}

export async function deleteInitiativeInWorkspace(
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(initiatives)
    .where(and(eq(initiatives.id, id), eq(initiatives.workspaceId, workspaceId)))
    .returning({ id: initiatives.id });
  return rows.length > 0;
}

export async function updateTeamInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<Omit<InsertTeam, "workspaceId">>,
): Promise<Team | undefined> {
  const [row] = await db
    .update(teams)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(teams.id, id), eq(teams.workspaceId, workspaceId)))
    .returning();
  return row;
}

/**
 * Mirrors storage.deleteTeam's default-team guard (server/storage.ts:364-369):
 * the default team throw is a deliberate exception to the zero-leakage rule
 * (a real error, not a 404), but only for teams the workspace actually owns -
 * a foreign or missing team still returns false, never throws.
 */
export async function deleteTeamInWorkspace(id: string, workspaceId: string): Promise<boolean> {
  const [team] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.id, id), eq(teams.workspaceId, workspaceId)))
    .limit(1);
  if (!team) return false;
  if (team.isDefault) {
    throw new Error("Cannot delete the default team");
  }

  const rows = await db
    .delete(teams)
    .where(and(eq(teams.id, id), eq(teams.workspaceId, workspaceId)))
    .returning({ id: teams.id });
  return rows.length > 0;
}

export async function updateIntegrationInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<{
    credentials: any;
    configuration: any;
    status: "active" | "error" | "disconnected";
    integrationName: string;
    lastSyncedAt: Date;
    substrate: "native" | "composio";
    composioConnectedAccountId: string | null;
  }>,
) {
  const [row] = await db
    .update(integrations)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(integrations.id, id), eq(integrations.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function deleteIntegrationInWorkspace(
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db
    .delete(integrations)
    .where(and(eq(integrations.id, id), eq(integrations.workspaceId, workspaceId)))
    .returning({ id: integrations.id });
  return rows.length > 0;
}

export async function updateAgentActionInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<{
    status: "proposed" | "approved" | "executing" | "completed" | "failed" | "rejected" | "expired";
    approvedByUserId: string;
    approvedAt: Date;
    executedAt: Date;
    executionResult: any;
    errorMessage: string | null;
    actionPayload: Record<string, unknown>;
    rejectedByUserId: string | null;
    rejectedAt: Date | null;
  }>,
) {
  const [row] = await db
    .update(agentActions)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(agentActions.id, id), eq(agentActions.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function updateStrategyRoomInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<Pick<StrategyRoom, "title" | "description" | "status" | "summary" | "completedAt">>,
) {
  const [row] = await db
    .update(strategyRooms)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(strategyRooms.id, id), eq(strategyRooms.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function updateStrategicDecisionInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<
    Pick<
      StrategicDecision,
      | "title"
      | "description"
      | "rationale"
      | "status"
      | "impact"
      | "tags"
      | "decidedAt"
      | "linkedObjectiveId"
      | "linkedKeyResultId"
      | "linkedInitiativeId"
    >
  >,
) {
  const [row] = await db
    .update(strategicDecisions)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(strategicDecisions.id, id), eq(strategicDecisions.workspaceId, workspaceId)))
    .returning();
  return row;
}

// Reader + delete for decisions. A foreign-workspace id yields null / no row,
// so routes answer 404 for it exactly as for a missing id (never 403).
export async function getStrategicDecisionInWorkspace(id: string, workspaceId: string) {
  const [decision] = await db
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
    .where(and(eq(strategicDecisions.id, id), eq(strategicDecisions.workspaceId, workspaceId)));
  return decision ?? null;
}

export async function deleteStrategicDecisionInWorkspace(id: string, workspaceId: string) {
  const [row] = await db
    .delete(strategicDecisions)
    .where(and(eq(strategicDecisions.id, id), eq(strategicDecisions.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function updatePulseInsightInWorkspace(
  id: string,
  workspaceId: string,
  data: Partial<Pick<typeof pulseInsights.$inferSelect, "isRead" | "isDismissed">>,
) {
  const [row] = await db
    .update(pulseInsights)
    .set(data)
    .where(and(eq(pulseInsights.id, id), eq(pulseInsights.workspaceId, workspaceId)))
    .returning();
  return row;
}
