import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace, requireEditor } from "../middleware/auth";
import {
  getInitiative,
  getWorkspaceInitiatives,
  createInitiativeWithKrLinks,
  linkInitiativeToKR,
  unlinkInitiativeFromKR,
  createAuditLog,
  getWorkspaceKeyResultsWithContext,
  getWorkspaceRoadmapData,
  getWorkspaceInitiativeDependencies,
  getTeam,
  getIntegrationByType,
} from "../storage";
import { canAssignToTeam, resolveDefaultTeamId, TeamAccessError } from "../lib/teams/team-access";
import { markDashboardStale, markTeamDashboardStale, markPlanNarrativeStaleForEntities, markKrNarrativeStaleForEntities, recomputeDrift } from "../edition-pace";
import { getActiveUserIdsForTeam } from "../lib/teams/team-resolve";
import {
  setInitiativeAssignees,
  getInitiativeAssignees,
} from "../lib/initiatives/assignees";
import { notifyInitiativeAssigned } from "../lib/notifications/assignment";
import { initiativeTaskCount } from "../lib/tasks/storage";
import { findNonWorkspaceMembers, isPersonMember } from "../lib/workspace/validate-members";
import {
  getKeyResultInWorkspace,
  getInitiativeInWorkspace,
  getInitiativeKrLinksInWorkspace,
  getInitiativesForKeyResultInWorkspace,
  updateInitiativeInWorkspace,
  InitiativeChangedError,
  deleteInitiativeInWorkspace,
  updateIntegrationInWorkspace,
} from "../storage-scoped";
import { db } from "../db";
import {
  initiativeComments,
  initiativeKrLinks,
  initiativeTags,
  keyResults,
  users,
} from "@shared/schema";
import { desc, eq } from "drizzle-orm";

const router = Router({ mergeParams: true });

/**
 * Fire-and-forget drift recompute. Called after edits that affect drift
 * signals (initiative PATCH, KR link/unlink) so the user sees an updated
 * drift state immediately rather than waiting for the scheduled cron.
 *
 * Errors are swallowed — recompute failure must never 500 the user's
 * underlying mutation. The proactive monitoring loop will catch up on
 * the next scheduled run.
 */
function fireDriftRecompute(workspaceId: string): void {
  // void the promise so async errors don't surface as unhandled rejections.
  void recomputeDrift(workspaceId).catch((err) => {
    console.error(
      `[drift-recompute] failed for workspace ${workspaceId}:`,
      err,
    );
  });
}

/**
 * Fire-and-forget staleness fan-out for pace_narratives. Called AFTER res.json
 * so the response is not blocked by stale-marking writes the user never sees.
 * Eng-review E4: never await inline; never let errors bubble up to 500 the
 * underlying mutation.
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

// An agent owns nothing in v1 (decision 0015, D5), and an owner from outside the workspace never.
const OWNER_NOT_A_PERSON = "The owner must be a person in this workspace";

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createInitiativeSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  startDate: z.string().date(),
  endDate: z.string().date(),
  keyResultIds: z.array(z.string().uuid()).min(1, "Exactly one Key Result must be linked").max(1, "Only one Key Result can be linked per initiative"),
  externalLink: z.string().url().optional(),
  externalIntegrationType: z.enum(["jira", "linear", "clickup"]).optional(),
  tags: z.array(z.string()).optional(),
  status: z.enum(["not_started", "in_progress", "blocked", "completed"]).optional().default("not_started"),
  assigneeIds: z.array(z.string().uuid()).optional(),
});

export const updateInitiativeSchema = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  status: z.enum(["not_started", "in_progress", "blocked", "completed", "cancelled"]).optional(),
  blockerReason: z.string().max(500).nullable().optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  progressPercentage: z.number().min(0).max(100).optional(),
  // numeric(3,2): 0 counts for nothing toward the KR's work progress.
  weight: z.number().min(0).max(9.99).optional(),
  externalLink: z.string().url().optional().nullable(),
  externalIntegrationType: z.enum(["jira", "linear", "clickup"]).optional().nullable(),
  externalIntegrationId: z.string().optional().nullable(),
  assigneeIds: z.array(z.string().uuid()).optional(),
  // One-step Key Result swap, applied in the same transaction as the fields.
  keyResultId: z.string().uuid().optional(),
  // Undo safety: the values the caller last saw. A mismatch answers 409.
  expected: z
    .object({
      keyResultId: z.string().uuid(),
      teamId: z.string().uuid(),
      ownerId: z.string().uuid(),
      status: z.enum(["not_started", "in_progress", "blocked", "completed", "cancelled"]),
      progressPercentage: z.number(),
      startDate: z.string(),
      endDate: z.string(),
    })
    .partial()
    .optional(),
});

const addCommentSchema = z.object({
  content: z.string().min(1),
  parentCommentId: z.string().uuid().optional(),
});

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/initiatives/key-results
 * Get all KRs in workspace with objective context (for KR selector dropdowns)
 */
router.get("/key-results", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const { teamId } = req.query;
    // When viewing the default Company team, show all teams' key results
    let effectiveTeamId: string | undefined = teamId as string | undefined;
    if (teamId) {
      const team = await getTeam(teamId as string);
      if (team?.isDefault) {
        effectiveTeamId = undefined;
      }
    }
    const keyResults = await getWorkspaceKeyResultsWithContext(
      req.workspaceId!,
      effectiveTeamId ? { teamId: effectiveTeamId } : undefined
    );
    res.json({ success: true, data: { keyResults } });
  } catch (error) {
    console.error("Get workspace key results error:", error);
    res.status(500).json({ success: false, error: "Failed to get key results" });
  }
});

// ponytail: a fixed cap and no paging. A Key Result carries a handful of
// initiatives; add a cursor if one ever comes near this.
export const KR_INITIATIVES_LIMIT = 50;

/**
 * GET /api/workspaces/:workspaceId/initiatives/key-results/:keyResultId
 * The initiatives linked to one Key Result, newest first (the Key Result
 * sheet's "Linked work" list). A Key Result outside the workspace is a 404,
 * the same answer as one that does not exist.
 */
router.get("/key-results/:keyResultId", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const keyResultId = req.params.keyResultId as string;
    if (!(await getKeyResultInWorkspace(keyResultId, req.workspaceId!))) {
      return res.status(404).json({ success: false, error: "Key result not found" });
    }
    const initiatives = await getInitiativesForKeyResultInWorkspace(
      keyResultId,
      req.workspaceId!,
      KR_INITIATIVES_LIMIT,
    );
    res.json({ success: true, data: { initiatives } });
  } catch (error) {
    console.error("Get key result initiatives error:", error);
    res.status(500).json({ success: false, error: "Failed to get initiatives" });
  }
});

/**
 * GET /api/workspaces/:workspaceId/initiatives/roadmap-data
 * Get KR swim lane data for roadmap view
 */
router.get("/roadmap-data", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const { teamId } = req.query;
    // When viewing the default Company team, show all teams' roadmap data
    let effectiveTeamId: string | undefined = teamId as string | undefined;
    if (teamId) {
      const team = await getTeam(teamId as string);
      if (team?.isDefault) {
        effectiveTeamId = undefined;
      }
    }
    const roadmapData = await getWorkspaceRoadmapData(
      req.workspaceId!,
      effectiveTeamId ? { teamId: effectiveTeamId } : undefined
    );
    res.json({ success: true, data: roadmapData });
  } catch (error) {
    console.error("Get roadmap data error:", error);
    res.status(500).json({ success: false, error: "Failed to get roadmap data" });
  }
});

/**
 * GET /api/workspaces/:workspaceId/initiatives/dependencies
 * List all initiative dependencies in workspace
 */
router.get("/dependencies", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const dependencies = await getWorkspaceInitiativeDependencies(req.workspaceId!);
    res.json({ success: true, data: { dependencies } });
  } catch (error) {
    console.error("Get dependencies error:", error);
    res.status(500).json({ success: false, error: "Failed to get dependencies" });
  }
});

/**
 * GET /api/workspaces/:workspaceId/initiatives
 * List all initiatives in workspace
 */
router.get("/", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const { status, ownerId, teamId } = req.query;

    // When viewing the default Company team, show all teams' initiatives
    let effectiveTeamId: string | undefined = teamId as string | undefined;
    if (teamId) {
      const team = await getTeam(teamId as string);
      if (team?.isDefault) {
        effectiveTeamId = undefined;
      }
    }

    let initiatives = await getWorkspaceInitiatives(
      req.workspaceId!,
      effectiveTeamId ? { teamId: effectiveTeamId } : undefined
    );

    // Filter by status if provided
    if (status && typeof status === "string") {
      initiatives = initiatives.filter((i) => i.status === status);
    }

    // Filter by owner if provided
    if (ownerId && typeof ownerId === "string") {
      initiatives = initiatives.filter((i) => i.ownerId === ownerId);
    }

    res.json({ success: true, data: { initiatives } });
  } catch (error) {
    console.error("Get initiatives error:", error);
    res.status(500).json({ success: false, error: "Failed to get initiatives" });
  }
});

/**
 * POST /api/workspaces/:workspaceId/initiatives
 * Create a new initiative
 */
router.post(
  "/",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const validation = createInitiativeSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const data = validation.data;

      if (data.endDate < data.startDate) {
        return res.status(400).json({ success: false, error: "End date cannot be before start date" });
      }
      // Scope-check every linked KR before any writes (H5), so a foreign KR
      // id 404s without creating an orphan initiative.
      for (const krId of data.keyResultIds) {
        const kr = await getKeyResultInWorkspace(krId, req.workspaceId!);
        if (!kr) {
          return res.status(404).json({ success: false, error: "Key result not found" });
        }
      }

      // Resolve teamId — either explicit (validate permission) or default from role+teams
      let resolvedTeamId: string;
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
              error: "You don't have permission to assign initiatives to this team",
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
              `[initiatives.POST] NO_COMPANY_TEAM for workspace ${req.workspaceId} — missing default "Company" team`
            );
            return res.status(500).json({
              success: false,
              error: "Workspace is missing its Company default team — cannot create initiative. Contact support.",
            });
          }
        }
        throw err;
      }

      if (data.ownerId && !(await isPersonMember(req.workspaceId!, data.ownerId))) {
        return res.status(400).json({ success: false, error: OWNER_NOT_A_PERSON });
      }

      // Validate assigneeIds BEFORE createInitiative so partial failures don't
      // leave an orphan initiative with silently-dropped assignees. Matches
      // PATCH's behavior (symmetry).
      if (data.assigneeIds && data.assigneeIds.length > 0) {
        const nonMembers = await findNonWorkspaceMembers(
          req.workspaceId!,
          data.assigneeIds
        );
        if (nonMembers.length > 0) {
          return res.status(400).json({
            success: false,
            error: "One or more users are not members of this workspace",
          });
        }
      }

      const initiative = await createInitiativeWithKrLinks({
        workspaceId: req.workspaceId!,
        teamId: resolvedTeamId,
        title: data.title,
        description: data.description,
        ownerId: data.ownerId || req.user!.id,
        startDate: data.startDate,
        endDate: data.endDate,
        status: data.status,
        externalLink: data.externalLink,
        externalIntegrationType: data.externalIntegrationType,
      }, data.keyResultIds);

      // Add tags if provided
      if (data.tags && data.tags.length > 0) {
        for (const tag of data.tags) {
          await db.insert(initiativeTags).values({
            initiativeId: initiative.id,
            tagName: tag,
          });
        }
      }

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "initiative_created",
        entityType: "initiative",
        entityId: initiative.id,
      });

      // Assignee membership already validated above, so just apply them.
      if (data.assigneeIds && data.assigneeIds.length > 0) {
        const result = await setInitiativeAssignees(
          initiative.id,
          data.assigneeIds,
          req.user!.id
        );
        if (result.added.length > 0) {
          await notifyInitiativeAssigned({
            initiativeId: initiative.id,
            addedUserIds: result.added,
            assignerName: req.user!.fullName || req.user!.email,
          });
          await createAuditLog({
            workspaceId: req.workspaceId!,
            userId: req.user!.id,
            action: "initiative_assignee_changed",
            entityType: "initiative",
            entityId: initiative.id,
            metadata: { addedUserIds: result.added, removedUserIds: [] },
          });
        }
      }

      res.status(201).json({ success: true, data: { initiative } });
      fireNarrativeStale(req.workspaceId!, resolvedTeamId);
      // Ch.5: mark plan-detail narrative(s) stale for any plan containing
      // this initiative via its KR links. Fire-and-forget; helper is
      // internally try/catch'd (warn-only).
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "initiative",
            initiative.id,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] initiative stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            initiativeId: initiative.id,
          }),
        );
    } catch (error) {
      console.error("Create initiative error:", error);
      res.status(500).json({ success: false, error: "Failed to create initiative" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/initiatives/:initiativeId
 * Get a specific initiative with details
 */
router.get(
  "/:initiativeId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const initiative = await getInitiative(initiativeId);
      if (!initiative || initiative.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      // Get linked key results
      const krLinks = await db
        .select()
        .from(initiativeKrLinks)
        .where(eq(initiativeKrLinks.initiativeId, initiative.id));

      // Get tags
      const tags = await db
        .select()
        .from(initiativeTags)
        .where(eq(initiativeTags.initiativeId, initiative.id));

      // Get comments with user info
      const comments = await db
        .select({
          comment: initiativeComments,
          user: {
            id: users.id,
            fullName: users.fullName,
            avatarUrl: users.avatarUrl,
          },
        })
        .from(initiativeComments)
        .innerJoin(users, eq(initiativeComments.userId, users.id))
        .where(eq(initiativeComments.initiativeId, initiative.id))
        .orderBy(desc(initiativeComments.createdAt));

      // Get assignees
      const assignees = await getInitiativeAssignees(initiative.id);

      // Get linked KR summary (1:1 invariant — take the first link if any)
      const krLink = krLinks[0];
      let kr: {
        id: string;
        title: string;
        status: string;
        currentValue: string | null;
        baseline: string | null;
        target: string | null;
        unit: string | null;
        progressPercent: number;
      } | null = null;
      if (krLink) {
        const [krRow] = await db
          .select({
            id: keyResults.id,
            title: keyResults.title,
            status: keyResults.status,
            currentValue: keyResults.currentValue,
            baseline: keyResults.baseline,
            target: keyResults.target,
            unit: keyResults.unit,
          })
          .from(keyResults)
          .where(eq(keyResults.id, krLink.keyResultId));
        if (krRow) {
          // Compute progress percent: ((current - baseline) / (target - baseline)) * 100
          // Clamped to [0, 100]. Matches the project's standard formula.
          const baseline = Number(krRow.baseline);
          const target = Number(krRow.target);
          const current = Number(krRow.currentValue);
          const progressPercent =
            target === baseline
              ? 0
              : Math.max(
                  0,
                  Math.min(
                    100,
                    Math.round(
                      ((current - baseline) / (target - baseline)) * 100,
                    ),
                  ),
                );
          kr = { ...krRow, progressPercent };
        }
      }

      // Get owner profile
      const [ownerRow] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          avatarUrl: users.avatarUrl,
        })
        .from(users)
        .where(eq(users.id, initiative.ownerId));

      res.json({
        success: true,
        data: {
          initiative,
          taskCount: await initiativeTaskCount(initiative.id, req.workspaceId!),
          keyResultIds: krLinks.map((l) => l.keyResultId),
          kr,
          owner: ownerRow ?? null,
          tags: tags.map((t) => t.tagName),
          comments: comments.map((c) => ({
            ...c.comment,
            user: c.user,
          })),
          assignees,
        },
      });
    } catch (error) {
      console.error("Get initiative error:", error);
      res.status(500).json({ success: false, error: "Failed to get initiative" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/initiatives/:initiativeId
 * Update an initiative
 */
router.patch(
  "/:initiativeId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const validation = updateInitiativeSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const existing = await getInitiative(initiativeId);
      if (!existing || existing.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      const data = validation.data;

      if (existing.externalIntegrationType && existing.externalIntegrationId &&
        (data.startDate !== undefined || data.endDate !== undefined || data.status !== undefined || data.progressPercentage !== undefined)) {
        return res.status(409).json({ success: false, error: "Update the schedule and progress in the connected tool." });
      }

      // Validate date ordering: end date must not be before start date
      const effectiveStart = data.startDate ?? existing.startDate;
      const effectiveEnd = data.endDate ?? existing.endDate;
      if (effectiveStart && effectiveEnd && effectiveEnd < effectiveStart) {
        return res.status(400).json({ success: false, error: "End date cannot be before start date" });
      }

      // If teamId is being changed, validate permission and prepare audit log
      let oldTeamId: string | null = null;
      if (data.teamId) {
        if (existing.teamId !== data.teamId) {
          const allowed = await canAssignToTeam(
            req.user!.id,
            req.workspaceId!,
            req.workspaceRole!,
            data.teamId,
          );
          if (!allowed) {
            return res.status(403).json({
              success: false,
              error: "You don't have permission to move this initiative to that team",
            });
          }
          oldTeamId = existing.teamId;
        }
      }

      const { assigneeIds, keyResultId, expected, ...restData } = data;

      // R5: every check runs before any write, so a failed request leaves the
      // old link and the old field values.
      if (assigneeIds !== undefined && assigneeIds.length > 0) {
        const current = (await getInitiativeAssignees(initiativeId)).map((a) => a.userId);
        const nonMembers = await findNonWorkspaceMembers(req.workspaceId!, assigneeIds, current);
        if (nonMembers.length > 0) {
          return res.status(400).json({
            success: false,
            error: "One or more users are not members of this workspace",
          });
        }
      }
      // The current owner stays valid, so an edit to another field never fails on it.
      if (data.ownerId && data.ownerId !== existing.ownerId && !(await isPersonMember(req.workspaceId!, data.ownerId))) {
        return res.status(400).json({ success: false, error: OWNER_NOT_A_PERSON });
      }
      let swapKeyResultId: string | undefined;
      if (keyResultId !== undefined) {
        const links = await getInitiativeKrLinksInWorkspace(initiativeId, req.workspaceId!);
        if (!links.some((l) => l.keyResultId === keyResultId)) {
          const kr = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
          if (!kr) {
            return res.status(404).json({ success: false, error: "Key Result not found" });
          }
          swapKeyResultId = keyResultId;
        }
      }

      if (
        data.progressPercentage !== undefined &&
        !existing.externalLink &&
        (await initiativeTaskCount(initiativeId, req.workspaceId!)) > 0
      ) {
        return res.status(400).json({ success: false, error: "Progress comes from this initiative's tasks" });
      }

      const updates: any = { ...restData };
      if (data.progressPercentage !== undefined) {
        updates.progressPercentage = String(data.progressPercentage);
      }
      // Completed means 100%, unless the request names a progress itself.
      if (data.status === "completed" && existing.status !== "completed" && data.progressPercentage === undefined) {
        updates.progressPercentage = "100";
      }

      if (swapKeyResultId) {
        // The old link is still in place, so the old plan and KR narratives resolve.
        await markPlanNarrativeStaleForEntities("initiative", initiativeId, req.workspaceId!);
        await markKrNarrativeStaleForEntities("initiative", initiativeId, req.workspaceId!);
      }

      let updated;
      try {
        updated = await updateInitiativeInWorkspace(initiativeId, req.workspaceId!, updates, {
          keyResultId: swapKeyResultId,
          auditUserId: req.user!.id,
          expected,
        });
      } catch (err) {
        if (err instanceof InitiativeChangedError) {
          return res.status(409).json({ success: false, error: "changed" });
        }
        throw err;
      }
      if (!updated) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }
      const { previousKeyResultId, ...initiative } = updated;

      if (swapKeyResultId && previousKeyResultId !== swapKeyResultId) {
        await createAuditLog({
          workspaceId: req.workspaceId!,
          userId: req.user!.id,
          action: "initiative.key_result_changed",
          entityType: "initiative",
          entityId: initiativeId,
          metadata: { from: previousKeyResultId ?? null, to: swapKeyResultId },
        });
      }

      if (oldTeamId !== null && data.teamId) {
        await createAuditLog({
          workspaceId: req.workspaceId!,
          userId: req.user!.id,
          action: "initiative_team_changed",
          entityType: "initiative",
          entityId: initiativeId,
          metadata: { fromTeamId: oldTeamId, toTeamId: data.teamId },
        });
      }

      // Handle assignees if provided (membership checked above).
      if (assigneeIds !== undefined) {
        const result = await setInitiativeAssignees(
          initiativeId,
          assigneeIds,
          req.user!.id
        );
        if (result.added.length > 0 || result.removed.length > 0) {
          if (result.added.length > 0) {
            await notifyInitiativeAssigned({
              initiativeId,
              addedUserIds: result.added,
              assignerName: req.user!.fullName || req.user!.email,
            });
          }
          await createAuditLog({
            workspaceId: req.workspaceId!,
            userId: req.user!.id,
            action: "initiative_assignee_changed",
            entityType: "initiative",
            entityId: initiativeId,
            metadata: {
              addedUserIds: result.added,
              removedUserIds: result.removed,
            },
          });
        }
      }

      // Trigger an async drift recompute so any drift state on the list
      // page reflects the edit immediately. Fire-and-forget; failure is
      // logged but never breaks the user's PATCH.
      fireDriftRecompute(req.workspaceId!);

      res.json({ success: true, data: { initiative } });
      // Stale both the previous team (if reassigned) and the current team.
      const newTeamId = initiative?.teamId ?? existing.teamId;
      fireNarrativeStale(req.workspaceId!, newTeamId);
      if (oldTeamId && oldTeamId !== newTeamId) {
        fireNarrativeStale(req.workspaceId!, oldTeamId);
      }
      // Ch.5: mark plan-detail narrative(s) stale for any plan containing
      // this initiative via its KR links. Fire-and-forget; helper is
      // internally try/catch'd (warn-only).
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "initiative",
            initiativeId,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] initiative stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            initiativeId,
          }),
        );
      // Ch.3: an initiative status/edit change moves the trajectory of every
      // KR it links to. Resolve those KRs and stale their kr-detail narratives.
      // Fire-and-forget; helper swallows its own errors.
      void markKrNarrativeStaleForEntities(
        "initiative",
        initiativeId,
        req.workspaceId!,
      );
    } catch (error) {
      console.error("Update initiative error:", error);
      res.status(500).json({ success: false, error: "Failed to update initiative" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/initiatives/:initiativeId
 * Delete an initiative
 */
router.delete(
  "/:initiativeId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const existing = await getInitiative(initiativeId);
      if (!existing || existing.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      // Ch.5: PRE-delete inline — the resolver walks
      // initiative → initiative_kr_links → keyResults → objectives → plans
      // via DB joins, which would return empty after the cascade. Helper is
      // already internally try/catch'd (warn-only), so this never throws.
      await markPlanNarrativeStaleForEntities(
        "initiative",
        initiativeId,
        req.workspaceId!,
      );

      await deleteInitiativeInWorkspace(initiativeId, req.workspaceId!);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "initiative_deleted",
        entityType: "initiative",
        entityId: initiativeId,
      });

      res.json({ success: true });
      fireNarrativeStale(req.workspaceId!, existing.teamId);
    } catch (error) {
      console.error("Delete initiative error:", error);
      res.status(500).json({ success: false, error: "Failed to delete initiative" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/initiatives/:initiativeId/link-kr/:keyResultId
 * Link initiative to a key result
 */
router.post(
  "/:initiativeId/link-kr/:keyResultId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const keyResultId = req.params.keyResultId as string;

      const existing = await getInitiative(initiativeId);
      if (!existing || existing.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      const kr = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!kr) {
        return res.status(404).json({ success: false, error: "Key result not found" });
      }

      // An initiative must stay linked to exactly one KR. Linking the KR it's
      // already on is idempotent; linking a different one while a link exists
      // requires unlinking first (the client's KR-change flow does this).
      const currentLinks = await getInitiativeKrLinksInWorkspace(initiativeId, req.workspaceId!);
      if (currentLinks.some((link) => link.keyResultId === keyResultId)) {
        return res.json({ success: true });
      }
      if (currentLinks.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Initiative is already linked to a key result; unlink it first",
        });
      }

      await linkInitiativeToKR(initiativeId, keyResultId);
      fireDriftRecompute(req.workspaceId!);
      res.json({ success: true });
      // Ch.5: link row is now in place — fan out to any plan(s) reachable
      // via the new link. Fire-and-forget; helper is internally try/catch'd.
      Promise.resolve()
        .then(() =>
          markPlanNarrativeStaleForEntities(
            "initiative",
            initiativeId,
            req.workspaceId!,
          ),
        )
        .catch((err) =>
          console.error("[pace-ch5] initiative stale-trigger failed", {
            err,
            workspaceId: req.workspaceId,
            initiativeId,
          }),
        );
      // Ch.3: the newly-linked KR now has this initiative in its context;
      // invalidate its kr-detail narrative. The link row is in place, so the
      // resolver reaches the KR. Fire-and-forget; helper swallows its errors.
      void markKrNarrativeStaleForEntities(
        "initiative",
        initiativeId,
        req.workspaceId!,
      );
    } catch (error) {
      console.error("Link KR error:", error);
      res.status(500).json({ success: false, error: "Failed to link key result" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/initiatives/:initiativeId/link-kr/:keyResultId
 * Unlink initiative from a key result
 */
router.delete(
  "/:initiativeId/link-kr/:keyResultId",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const keyResultId = req.params.keyResultId as string;

      // H6: scope the initiative to the caller's workspace before anything
      // else - the route previously never loaded it at all.
      const existing = await getInitiativeInWorkspace(initiativeId, req.workspaceId!);
      if (!existing) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      // Ch.5: PRE-unlink inline — the resolver walks
      // initiative → initiative_kr_links → keyResults → objectives → plans,
      // so the link row must still exist to reach the plan being unlinked.
      // Helper is already internally try/catch'd (warn-only), so this never throws.
      await markPlanNarrativeStaleForEntities(
        "initiative",
        initiativeId,
        req.workspaceId!,
      );
      // Ch.3: same PRE-unlink reasoning — the kr-detail resolver also walks the
      // link row to reach the KR being unlinked, so it must run before the
      // unlink removes the row. Helper is warn-only; never throws.
      await markKrNarrativeStaleForEntities(
        "initiative",
        initiativeId,
        req.workspaceId!,
      );

      await unlinkInitiativeFromKR(initiativeId, keyResultId);
      fireDriftRecompute(req.workspaceId!);
      res.json({ success: true });
    } catch (error) {
      console.error("Unlink KR error:", error);
      res.status(500).json({ success: false, error: "Failed to unlink key result" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/initiatives/:initiativeId/comments
 * Add a comment to an initiative
 */
router.post(
  "/:initiativeId/comments",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const validation = addCommentSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const existing = await getInitiative(initiativeId);
      if (!existing || existing.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      const comment = await db
        .insert(initiativeComments)
        .values({
          initiativeId: initiativeId,
          userId: req.user!.id,
          content: validation.data.content,
          parentCommentId: validation.data.parentCommentId,
        })
        .returning();

      res.status(201).json({ success: true, data: { comment: comment[0] } });
    } catch (error) {
      console.error("Add comment error:", error);
      res.status(500).json({ success: false, error: "Failed to add comment" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/initiatives/:initiativeId/sync
 * Manual sync trigger for external integration
 */
router.post(
  "/:initiativeId/sync",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const initiative = await getInitiative(initiativeId);
      if (!initiative || initiative.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      const integrationType = initiative.externalIntegrationType;
      if (!initiative.externalIntegrationId || (integrationType !== "linear" && integrationType !== "jira")) {
        return res.status(400).json({ success: false, error: "Initiative is not linked to a supported integration project" });
      }

      const { getFreshCredentials } = await import("../lib/integrations/fresh-credentials");

      const integration = await getIntegrationByType(req.workspaceId!, integrationType);
      if (!integration || integration.status !== "active") {
        return res.status(400).json({ success: false, error: `${integrationType === "linear" ? "Linear" : "Jira"} integration not connected` });
      }

      // Decrypt + single-flight refresh + persist live in one place (H14/M12).
      const credentials = await getFreshCredentials(integration);
      if (!credentials) {
        return res.status(401).json({ success: false, error: `${integrationType === "linear" ? "Linear" : "Jira"} token expired. Please reconnect in Settings.` });
      }

      let result: { success: boolean; progressPercentage?: number; status?: string; issueStats?: any; error?: string };

      if (integrationType === "linear") {
        const { syncLinearInitiative } = await import("../lib/integrations/linear-sync");
        result = await syncLinearInitiative(
          req.workspaceId!,
          initiative.id,
          initiative.externalIntegrationId,
          credentials.access_token
        );
      } else {
        const { syncJiraInitiative } = await import("../lib/integrations/jira-sync");
        const config = integration.configuration as Record<string, any> | null;
        const cloudId = config?.cloudId;
        if (!cloudId) {
          return res.status(500).json({ success: false, error: "Jira cloudId not found in integration configuration" });
        }
        result = await syncJiraInitiative(
          req.workspaceId!,
          initiative.id,
          initiative.externalIntegrationId,
          credentials.access_token,
          cloudId
        );
      }

      if (result.success) {
        const updated = await getInitiative(initiativeId);
        res.json({ success: true, initiative: updated, syncResult: result });
      } else {
        res.status(500).json({ success: false, error: result.error });
      }
    } catch (error) {
      console.error("Sync initiative error:", error);
      res.status(500).json({ success: false, error: "Failed to sync initiative" });
    }
  }
);

export default router;
