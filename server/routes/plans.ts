import { Router, Request, Response } from "express";
import { z } from "zod";
import { krValueSchema } from "@shared/kr-value";
import { measurementFrequencyEnum } from "@shared/schema";
import { and } from "drizzle-orm";
import { requireAuth, requireWorkspace, requireEditor } from "../middleware/auth";
import {
  getPlan,
  getWorkspacePlans,
  getUserVisiblePlans,
  withComputedProgress,
  getInitiativeCountsByPlan,
  createPlan,
  getPlanObjectives,
  createObjective,
  getObjectiveKeyResults,
  createKeyResult,
  getKRCheckins,
  createKRCheckin,
  createAuditLog,
  getDefaultTeam,
  getTeam,
  getWorkspaceTeams,
  getWorkspaceKrRelationships,
  computeObjectiveProgress,
  calculateKRProgress,
  getUserNames,
} from "../storage";
import { canAssignToTeam, resolveDefaultTeamId, TeamAccessError } from "../lib/teams/team-access";
import { liveKrStatus } from "../lib/kr/live-status";
import { getWorkProgressByKeyResult } from "../lib/initiatives/work-progress";
import {
  getKeyResultInWorkspace,
  updateKeyResultInWorkspace,
  deleteKeyResultInWorkspace,
  getObjectiveInWorkspace,
  updateObjectiveInWorkspace,
  deleteObjectiveInWorkspace,
  createKrRelationshipInWorkspace,
  deleteKrRelationshipInWorkspace,
  updatePlanInWorkspace,
  deletePlanInWorkspace,
} from "../storage-scoped";
import { planCreateGuards, planFieldsFrom, planDeleteRefusal, krLinkGuard } from "../edition-plans";
import { markDashboardStale, markTeamDashboardStale, markPlanNarrativeStaleForEntities, markKrNarrativeStaleForEntities, deletePlanNarrative } from "../edition-pace";
import {
  getTeamForKr,
  getActiveUserIdsForTeam,
} from "../lib/teams/team-resolve";
import { workspaces } from "../../shared/schema";

/**
 * Fire-and-forget staleness fan-out for pace_narratives. Called AFTER res.json
 * so the response is not blocked by stale-marking writes the user never sees.
 * Eng-review E4 contract: never await inline; never let errors bubble up to
 * 500 the underlying mutation.
 */
function fireNarrativeStale(
  workspaceId: string,
  teamId: string | null | undefined,
): void {
  Promise.resolve()
    .then(async () => {
      await markDashboardStale({ workspaceId });
      if (teamId) {
        const memberIds = await getActiveUserIdsForTeam(teamId);
        await markTeamDashboardStale({
          workspaceId,
          teamId,
          affectedUserIds: memberIds,
        });
      }
    })
    .catch((err) =>
      console.error("[pace-narrative] stale-trigger failed", {
        err,
        workspaceId,
      }),
    );
}

const router = Router({ mergeParams: true }); // mergeParams to access :workspaceId

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createPlanSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  teamId: z.string().uuid().optional().nullable(),
  timePeriodStart: z.string(), // ISO date string
  timePeriodEnd: z.string(),
  ownerId: z.string().uuid().optional(), // Defaults to current user
});

const updatePlanSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().optional(),
  status: z.enum(["draft", "active", "at_risk", "on_track", "completed", "archived"]).optional(),
  visibility: z.enum(["public", "private"]).optional(),
  teamId: z.string().uuid().optional().nullable(),
  orderIndex: z.number().optional(),
  timePeriodStart: z.string().optional(),
  timePeriodEnd: z.string().optional(),
});

const createObjectiveSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  ownerId: z.string().uuid().optional(),
});

const updateObjectiveSchema = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  orderIndex: z.number().optional(),
});

export const createKeyResultSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  ownerId: z.string().uuid(),
  unit: z.string().optional(),
  baseline: krValueSchema.optional(),
  target: krValueSchema.optional(),
  weight: z.number().min(0.5).max(2).optional(),
  measurementFrequency: z.enum(measurementFrequencyEnum.enumValues).optional(),
});

const updateKeyResultSchema = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  unit: z.string().optional(),
  baseline: krValueSchema.optional(),
  target: krValueSchema.optional(),
  currentValue: krValueSchema.optional(),
  weight: z.number().min(0.5).max(2).optional(),
  status: z.enum(["not_started", "on_track", "at_risk", "behind", "achieved"]).optional(),
  orderIndex: z.number().optional(),
});

const createCheckinSchema = z.object({
  newValue: krValueSchema,
  confidence: z.enum(["low", "medium", "high"]).optional(),
  status: z.enum(["not_started", "on_track", "at_risk", "behind", "achieved"]).optional(),
  comment: z.string().optional(),
});

// Helper: enrich KRs with computed progressPercentage from baseline/target/current
function enrichKrProgress<T extends { baseline: string | null; target: string | null; currentValue: string | null; progressPercentage: string | null }>(kr: T): T & { progressPercentage: string } {
  const baseline = parseFloat(kr.baseline || "0");
  const target = parseFloat(kr.target || "0");
  const current = parseFloat(kr.currentValue || "0");
  const computed = calculateKRProgress(baseline, target, current);
  return { ...kr, progressPercentage: String(computed) };
}

// Helper: enrich KRs with computed progressPercentage AND derived status from time-based algorithm
function enrichKrFull<T extends { baseline: string | null; target: string | null; currentValue: string | null; progressPercentage: string | null; status: string | null }>(
  kr: T,
  planStart: string | null,
  planEnd: string | null
): T & { progressPercentage: string; status: string } {
  const baseline = parseFloat(kr.baseline || "0");
  const target = parseFloat(kr.target || "0");
  const current = parseFloat(kr.currentValue || "0");
  const progress = calculateKRProgress(baseline, target, current);

  const derivedStatus = liveKrStatus(kr, planStart, planEnd);

  return { ...kr, progressPercentage: String(progress), status: derivedStatus };
}

// ============================================================================
// PLAN ROUTES
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/plans
 * List all plans in workspace
 */
router.get("/", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    let teamId = req.query.teamId as string | undefined;
    // When viewing the default Company team, show all teams' plans
    if (teamId) {
      const team = await getTeam(teamId);
      if (team?.isDefault) {
        teamId = undefined;
      }
    }
    const plans = await getUserVisiblePlans(
      req.workspaceId!,
      req.user!.id,
      req.workspaceRole!,
      teamId ? { teamId } : undefined
    );
    // The stored plans.progress_percentage is never updated: compute it on read.
    res.json({ success: true, data: { plans: await withComputedProgress(plans) } });
  } catch (error) {
    console.error("Get plans error:", error);
    res.status(500).json({ success: false, error: "Failed to get plans" });
  }
});

/**
 * POST /api/workspaces/:workspaceId/plans
 * Create a new plan
 */
router.post(
  "/",
  requireAuth,
  requireWorkspace,
  requireEditor,
  ...planCreateGuards,
  async (req: Request, res: Response) => {
    try {
      const validation = createPlanSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const data = validation.data;

      // Resolve teamId — either explicit (validate permission) or default from role+teams
      let resolvedTeamId: string | undefined;
      const workspaceRole = req.workspaceRole!;
      try {
        if (data.teamId) {
          const allowed = await canAssignToTeam(
            req.user!.id,
            req.workspaceId!,
            workspaceRole,
            data.teamId,
          );
          if (!allowed) {
            return res.status(403).json({
              success: false,
              error: "You don't have permission to create plans for this team",
            });
          }
          resolvedTeamId = data.teamId;
        } else {
          resolvedTeamId = await resolveDefaultTeamId(
            req.user!.id,
            req.workspaceId!,
            workspaceRole,
          );
        }
      } catch (err) {
        if (err instanceof TeamAccessError) {
          if (err.code === "TEAM_REQUIRED") {
            return res.status(400).json({
              success: false,
              error: "Please specify a team — you're a member of multiple teams",
            });
          }
          if (err.code === "NO_COMPANY_TEAM") {
            console.error(
              `[plans.POST] NO_COMPANY_TEAM for workspace ${req.workspaceId} — missing default "Company" team`
            );
            return res.status(500).json({
              success: false,
              error: "Workspace is missing its Company default team — cannot create plan. Contact support.",
            });
          }
        }
        throw err;
      }

      const plan = await createPlan({
        workspaceId: req.workspaceId!,
        name: data.name,
        description: data.description,
        ...planFieldsFrom(req.body),
        teamId: resolvedTeamId,
        timePeriodStart: data.timePeriodStart,
        timePeriodEnd: data.timePeriodEnd,
        ownerId: data.ownerId || req.user!.id,
        status: "draft",
        visibility: "public",
      });

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "plan_created",
        entityType: "plan",
        entityId: plan.id,
      });

      res.status(201).json({ success: true, data: { plan } });
      fireNarrativeStale(req.workspaceId!, resolvedTeamId);
    } catch (error) {
      console.error("Create plan error:", error);
      res.status(500).json({ success: false, error: "Failed to create plan" });
    }
  }
);

// ============================================================================
// STRATEGY HIERARCHY & KR RELATIONSHIP ROUTES
// (Must be before /:planId to avoid Express matching these as planId)
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/plans/strategy-hierarchy
 * Returns full hierarchy: company plans + team plans + objectives/KRs + relationships + teams
 */
router.get(
  "/strategy-hierarchy",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const companyTeam = await getDefaultTeam(workspaceId) ?? null;
      const allPlans = await withComputedProgress(await getWorkspacePlans(workspaceId));
      const allTeams = await getWorkspaceTeams(workspaceId);
      const relationships = await getWorkspaceKrRelationships(workspaceId);

      // Separate plans into company vs team
      const companyPlans = companyTeam
        ? allPlans.filter((p) => p.teamId === companyTeam.id)
        : allPlans.filter((p) => !p.teamId);
      const teamPlans = companyTeam
        ? allPlans.filter((p) => p.teamId && p.teamId !== companyTeam.id)
        : allPlans.filter((p) => !!p.teamId);

      // Enrich plans with objectives and key results (with computed progress + derived status)
      const enrichPlan = async (plan: typeof allPlans[0]) => {
        const objs = await getPlanObjectives(plan.id);
        const objectivesWithKRs = await Promise.all(
          objs.map(async (obj) => {
            const rawKrs = await getObjectiveKeyResults(obj.id);
            const krs = rawKrs.map(kr => enrichKrFull(kr, plan.timePeriodStart, plan.timePeriodEnd));
            const computed = computeObjectiveProgress(krs);
            return { ...obj, ...computed, keyResults: krs };
          })
        );
        return { ...plan, objectives: objectivesWithKRs };
      };

      const enrichedCompanyPlans = await Promise.all(companyPlans.map(enrichPlan));
      const enrichedTeamPlans = await Promise.all(teamPlans.map(enrichPlan));

      res.json({
        success: true,
        data: {
          companyTeam,
          companyPlans: enrichedCompanyPlans,
          teamPlans: enrichedTeamPlans,
          teams: allTeams,
          krRelationships: relationships,
        },
      });
    } catch (error) {
      console.error("Get strategy hierarchy error:", error);
      res.status(500).json({ success: false, error: "Failed to get strategy hierarchy" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/plans/kr-relationships
 * Returns all KR relationships for workspace
 */
router.get(
  "/kr-relationships",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const relationships = await getWorkspaceKrRelationships(req.workspaceId!);
      res.json({ success: true, data: { krRelationships: relationships } });
    } catch (error) {
      console.error("Get KR relationships error:", error);
      res.status(500).json({ success: false, error: "Failed to get KR relationships" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/plans/initiative-counts
 * Returns one row per plan with its real, plan-scoped initiative count.
 * Replaces the old client-side `initiative.teamId === plan.teamId` proxy
 * (Task 8 of the phase-c1-settings plan).
 */
router.get(
  "/initiative-counts",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const counts = await getInitiativeCountsByPlan(req.workspaceId!);
      res.json({ success: true, data: counts });
    } catch (error) {
      console.error("Get plan initiative counts error:", error);
      res.status(500).json({ success: false, error: "Failed to get initiative counts" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/plans/kr-relationships
 * Create a KR relationship
 */
router.post(
  "/kr-relationships",
  requireAuth,
  requireWorkspace,
  requireEditor,
  krLinkGuard,
  async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        krId: z.string(),
        relatedKrId: z.string(),
        relationshipType: z.enum(["parent", "dependency", "related"]),
      });
      const validation = schema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      if (validation.data.krId === validation.data.relatedKrId) {
        return res.status(400).json({
          success: false,
          error: "A key result cannot relate to itself",
        });
      }

      const relationship = await createKrRelationshipInWorkspace(req.workspaceId!, validation.data);
      if (!relationship) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "kr_relationship_created",
        entityType: "kr_relationship",
        entityId: relationship.id,
        metadata: validation.data,
      });

      res.status(201).json({ success: true, data: { krRelationship: relationship } });
    } catch (error) {
      console.error("Create KR relationship error:", error);
      res.status(500).json({ success: false, error: "Failed to create KR relationship" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/plans/kr-relationships/:relationshipId
 * Delete a KR relationship
 */
router.delete(
  "/kr-relationships/:relationshipId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const relationshipId = req.params.relationshipId as string;
      const deleted = await deleteKrRelationshipInWorkspace(relationshipId, req.workspaceId!);
      if (!deleted) {
        return res.status(404).json({ success: false, error: "KR relationship not found" });
      }

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "kr_relationship_deleted",
        entityType: "kr_relationship",
        entityId: relationshipId,
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Delete KR relationship error:", error);
      res.status(500).json({ success: false, error: "Failed to delete KR relationship" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/plans/:planId
 * Get a specific plan with objectives and key results
 */
router.get(
  "/:planId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const plan = await getPlan(planId);
      if (!plan || plan.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }

      // Get objectives with key results and computed progress + derived status
      const objectives = await getPlanObjectives(plan.id);
      const objectivesWithKRs = await Promise.all(
        objectives.map(async (objective) => {
          const rawKrs = await getObjectiveKeyResults(objective.id);
          const krs = rawKrs.map(kr => enrichKrFull(kr, plan.timePeriodStart, plan.timePeriodEnd));
          const computed = computeObjectiveProgress(krs);
          return { ...objective, ...computed, keyResults: krs };
        })
      );
      // The board view names each Key Result's owner: one query for all of them.
      const ownerNames = await getUserNames(
        objectivesWithKRs.flatMap((o) => o.keyResults.map((kr) => kr.ownerId)),
      );

      // Work progress (weighted initiatives) rides along on each KR row; it
      // is computed after the rollups above and never feeds them.
      const workProgress = await getWorkProgressByKeyResult(
        plan.workspaceId,
        objectivesWithKRs.flatMap((o) => o.keyResults.map((kr) => kr.id)),
      );

      res.json({
        success: true,
        data: {
          plan,
          objectives: objectivesWithKRs.map((o) => ({
            ...o,
            keyResults: o.keyResults.map((kr) => ({
              ...kr,
              ownerName: ownerNames.get(kr.ownerId) ?? null,
              workProgress: workProgress.get(kr.id) ?? null,
            })),
          })),
        },
      });
    } catch (error) {
      console.error("Get plan error:", error);
      res.status(500).json({ success: false, error: "Failed to get plan" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/plans/:planId
 * Update a plan
 */
router.patch(
  "/:planId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const validation = updatePlanSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const existingPlan = await getPlan(planId);
      if (!existingPlan || existingPlan.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }

      // Gate edit by current team membership (plans without a team are unrestricted for back-compat)
      if (existingPlan.teamId) {
        const canEdit = await canAssignToTeam(
          req.user!.id,
          req.workspaceId!,
          req.workspaceRole!,
          existingPlan.teamId,
        );
        if (!canEdit) {
          return res.status(403).json({
            success: false,
            error: "You don't have permission to edit plans for this team",
          });
        }
      }

      // If teamId is being changed, validate permission on the new team too
      const incomingTeamId = validation.data.teamId;
      if (incomingTeamId && incomingTeamId !== existingPlan.teamId) {
        const canMove = await canAssignToTeam(
          req.user!.id,
          req.workspaceId!,
          req.workspaceRole!,
          incomingTeamId,
        );
        if (!canMove) {
          return res.status(403).json({
            success: false,
            error: "You don't have permission to move this plan to that team",
          });
        }
      }

      const plan = await updatePlanInWorkspace(planId, req.workspaceId!, validation.data);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "plan_updated",
        entityType: "plan",
        entityId: planId,
        metadata: validation.data,
      });

      res.json({ success: true, data: { plan } });
      // Stale BOTH the old team (if plan moved) AND the new/current team.
      const updatedTeamId = plan?.teamId ?? existingPlan.teamId;
      fireNarrativeStale(req.workspaceId!, updatedTeamId);
      if (
        existingPlan.teamId &&
        updatedTeamId &&
        existingPlan.teamId !== updatedTeamId
      ) {
        fireNarrativeStale(req.workspaceId!, existingPlan.teamId);
      }
      // Ch.5: mark this plan's plan-detail narrative stale.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "plan",
            planId,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] plan stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            planId,
          }),
        );
    } catch (error) {
      console.error("Update plan error:", error);
      res.status(500).json({ success: false, error: "Failed to update plan" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/plans/:planId
 * Delete a plan
 */
router.delete(
  "/:planId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const existingPlan = await getPlan(planId);
      if (!existingPlan || existingPlan.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }

      // Gate delete by team membership (plans without a team are unrestricted for back-compat)
      if (existingPlan.teamId) {
        const canDelete = await canAssignToTeam(
          req.user!.id,
          req.workspaceId!,
          req.workspaceRole!,
          existingPlan.teamId,
        );
        if (!canDelete) {
          return res.status(403).json({
            success: false,
            error: "You don't have permission to delete plans for this team",
          });
        }
      }

      const refusal = await planDeleteRefusal(planId, req.workspaceId!);
      if (refusal) return res.status(409).json({ success: false, error: refusal });

      await deletePlanInWorkspace(planId, req.workspaceId!);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "plan_deleted",
        entityType: "plan",
        entityId: planId,
      });

      res.json({ success: true });
      fireNarrativeStale(req.workspaceId!, existingPlan.teamId);
      // Ch.5: clean up the plan-detail narrative row. Task 1 dropped the
      // surface_entity_id FK on pace_narratives, so we must remove this row
      // explicitly app-side (no cascade). Fire-and-forget.
      Promise.resolve()
        .then(() => deletePlanNarrative(req.workspaceId!, planId))
        .catch((err) =>
          console.error("[pace-ch5] deletePlanNarrative failed", {
            err,
            workspaceId: req.workspaceId,
            planId,
          }),
        );
    } catch (error) {
      console.error("Delete plan error:", error);
      res.status(500).json({ success: false, error: "Failed to delete plan" });
    }
  }
);

// ============================================================================
// OBJECTIVE ROUTES
// ============================================================================

/**
 * POST /api/workspaces/:workspaceId/plans/:planId/objectives
 * Create an objective
 */
router.post(
  "/:planId/objectives",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const validation = createObjectiveSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const plan = await getPlan(planId);
      if (!plan || plan.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }

      const objective = await createObjective({
        planId: plan.id,
        title: validation.data.title,
        description: validation.data.description,
        ownerId: validation.data.ownerId || plan.ownerId,
      });
      // A measures only plan shows no objectives layer. Adding an objective
      // turns the layer on for good.
      if (plan.measuresOnly) {
        await updatePlanInWorkspace(plan.id, req.workspaceId!, { measuresOnly: false });
      }

      res.status(201).json({ success: true, data: { objective } });
      // Ch.5: mark plan-detail narrative stale for the plan containing this objective.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "objective",
            objective.id,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] objective stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            objectiveId: objective.id,
          }),
        );
    } catch (error) {
      console.error("Create objective error:", error);
      res.status(500).json({ success: false, error: "Failed to create objective" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/plans/:planId/objectives/:objectiveId
 * Update an objective
 */
router.patch(
  "/:planId/objectives/:objectiveId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const objectiveId = req.params.objectiveId as string;
      const validation = updateObjectiveSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const objective = await getObjectiveInWorkspace(objectiveId, req.workspaceId!);
      if (!objective || objective.planId !== planId) {
        return res.status(404).json({ success: false, error: "Objective not found" });
      }

      const updated = await updateObjectiveInWorkspace(objectiveId, req.workspaceId!, validation.data);
      if (!updated) {
        return res.status(404).json({ success: false, error: "Objective not found" });
      }
      res.json({ success: true, data: { objective: updated } });
      // Ch.5: mark plan-detail narrative stale for the plan containing this objective.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "objective",
            objectiveId,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] objective stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            objectiveId,
          }),
        );
    } catch (error) {
      console.error("Update objective error:", error);
      res.status(500).json({ success: false, error: "Failed to update objective" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/plans/:planId/objectives/:objectiveId
 * Delete an objective
 */
router.delete(
  "/:planId/objectives/:objectiveId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const objectiveId = req.params.objectiveId as string;
      const objective = await getObjectiveInWorkspace(objectiveId, req.workspaceId!);
      if (!objective || objective.planId !== planId) {
        return res.status(404).json({ success: false, error: "Objective not found" });
      }

      // Ch.5: PRE-delete inline — the resolver walks objective → plan via DB
      // query, which would return empty after the cascade. Helper is already
      // internally try/catch'd (warn-only), so this never throws.
      await markPlanNarrativeStaleForEntities(
        "objective",
        objectiveId,
        req.workspaceId!,
      );

      const deleted = await deleteObjectiveInWorkspace(objectiveId, req.workspaceId!);
      if (!deleted) {
        return res.status(404).json({ success: false, error: "Objective not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Delete objective error:", error);
      res.status(500).json({ success: false, error: "Failed to delete objective" });
    }
  }
);

// ============================================================================
// KEY RESULT ROUTES
// ============================================================================

/**
 * POST /api/workspaces/:workspaceId/plans/:planId/objectives/:objectiveId/key-results
 * Create a key result
 */
router.post(
  "/:planId/objectives/:objectiveId/key-results",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const planId = req.params.planId as string;
      const objectiveId = req.params.objectiveId as string;
      const validation = createKeyResultSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const objective = await getObjectiveInWorkspace(objectiveId, req.workspaceId!);
      if (!objective || objective.planId !== planId) {
        return res.status(404).json({ success: false, error: "Objective not found" });
      }

      const data = validation.data;
      const keyResult = await createKeyResult({
        objectiveId: objective.id,
        title: data.title,
        description: data.description,
        ownerId: data.ownerId,
        unit: data.unit,
        baseline: data.baseline !== undefined ? String(data.baseline) : undefined,
        target: data.target !== undefined ? String(data.target) : undefined,
        currentValue: data.baseline !== undefined ? String(data.baseline) : undefined,
        weight: data.weight !== undefined ? String(data.weight) : undefined,
        measurementFrequency: data.measurementFrequency,
        status: "not_started",
      });

      res.status(201).json({ success: true, data: { keyResult } });
      // Ch.5: mark plan-detail narrative stale for any plan containing this KR.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "kr",
            keyResult.id,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] kr stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            keyResultId: keyResult.id,
          }),
        );
    } catch (error) {
      console.error("Create key result error:", error);
      res.status(500).json({ success: false, error: "Failed to create key result" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/plans/:planId/key-results/:keyResultId
 * Update a key result
 */
router.patch(
  "/:planId/key-results/:keyResultId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const keyResultId = req.params.keyResultId as string;
      const validation = updateKeyResultSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const keyResult = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!keyResult) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }

      const data = validation.data;
      const updates: any = { ...data };
      if (data.baseline !== undefined) updates.baseline = String(data.baseline);
      if (data.target !== undefined) updates.target = String(data.target);
      if (data.currentValue !== undefined) updates.currentValue = String(data.currentValue);
      if (data.weight !== undefined) updates.weight = String(data.weight);

      // If baseline is being changed and the client didn't send a currentValue,
      // and no check-ins exist yet, sync currentValue to the new baseline.
      // Otherwise the old currentValue (set to the old baseline at creation) would
      // produce phantom progress under the formula (current - baseline) / (target - baseline).
      if (data.baseline !== undefined && data.currentValue === undefined) {
        const checkins = await getKRCheckins(keyResultId, req.workspaceId!);
        if (checkins.length === 0) {
          updates.currentValue = String(data.baseline);
        }
      }

      const updated = await updateKeyResultInWorkspace(keyResultId, req.workspaceId!, updates);
      if (!updated) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }
      res.json({ success: true, data: { keyResult: updated } });
      // Ch.5: mark plan-detail narrative stale for any plan containing this KR.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "kr",
            keyResultId,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] kr stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            keyResultId,
          }),
        );
      // Ch.3: mark kr-detail narrative stale (status/current/target/etc. changed).
      // Fire-and-forget — the helper swallows its own errors; never block the
      // response or let a failure 500 the mutation.
      void markKrNarrativeStaleForEntities("kr", keyResultId, req.workspaceId!);
    } catch (error) {
      console.error("Update key result error:", error);
      res.status(500).json({ success: false, error: "Failed to update key result" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/plans/:planId/key-results/:keyResultId
 * Delete a key result
 */
router.delete(
  "/:planId/key-results/:keyResultId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const keyResultId = req.params.keyResultId as string;
      const keyResult = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!keyResult) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }

      // Ch.5: PRE-delete inline — the resolver walks KR → objective → plan
      // via DB joins, which would return empty after the cascade. Helper is
      // already internally try/catch'd (warn-only), so this never throws.
      await markPlanNarrativeStaleForEntities(
        "kr",
        keyResultId,
        req.workspaceId!,
      );
      // Ch.3: same PRE-delete reasoning — the kr-detail resolver also walks
      // KR → objective → plan to assert workspace, so it must run before the
      // cascade removes the KR. Helper is warn-only; never throws.
      await markKrNarrativeStaleForEntities("kr", keyResultId, req.workspaceId!);

      const deleted = await deleteKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!deleted) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Delete key result error:", error);
      res.status(500).json({ success: false, error: "Failed to delete key result" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/plans/:planId/key-results/:keyResultId/checkins
 * Get check-ins for a key result
 */
router.get(
  "/:planId/key-results/:keyResultId/checkins",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const keyResultId = req.params.keyResultId as string;
      const keyResult = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!keyResult) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }
      const checkins = await getKRCheckins(keyResultId, req.workspaceId!);
      res.json({ success: true, data: { checkins } });
    } catch (error) {
      console.error("Get checkins error:", error);
      res.status(500).json({ success: false, error: "Failed to get check-ins" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/plans/:planId/key-results/:keyResultId/checkins
 * Create a check-in
 */
router.post(
  "/:planId/key-results/:keyResultId/checkins",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const keyResultId = req.params.keyResultId as string;
      const validation = createCheckinSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const keyResult = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!keyResult) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }

      const data = validation.data;
      const checkin = await createKRCheckin({
        keyResultId: keyResult.id,
        userId: req.user!.id,
        previousValue: keyResult.currentValue,
        newValue: String(data.newValue),
        confidence: data.confidence,
        status: data.status,
        comment: data.comment,
      });

      // Get updated key result
      const updatedKR = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);

      res.status(201).json({ success: true, data: { checkin, keyResult: updatedKR } });
      // Fire-and-forget staleness fan-out (E4) — dashboard + team-dashboard + Ch.5 plan-detail.
      Promise.resolve()
        .then(async () => {
          await markDashboardStale({ workspaceId: req.workspaceId! });
          const teamId = await getTeamForKr(keyResult.id);
          if (teamId) {
            const memberIds = await getActiveUserIdsForTeam(teamId);
            await markTeamDashboardStale({
              workspaceId: req.workspaceId!,
              teamId,
              affectedUserIds: memberIds,
            });
          }
          // Ch.5: also mark the plan-detail narrative stale via the entity resolver.
          await markPlanNarrativeStaleForEntities(
            "checkin",
            checkin.id,
            req.workspaceId!,
          );
          // Ch.3: mark the kr-detail narrative stale. The KR id is already in
          // hand on the create path, so use the "kr" entity directly (skips the
          // checkin → kr lookup the resolver would otherwise do).
          await markKrNarrativeStaleForEntities(
            "kr",
            keyResult.id,
            req.workspaceId!,
          );
        })
        .catch((err) =>
          console.error("[pace-narrative] stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
          }),
        );
    } catch (error) {
      console.error("Create checkin error:", error);
      res.status(500).json({ success: false, error: "Failed to create check-in" });
    }
  }
);

export default router;
