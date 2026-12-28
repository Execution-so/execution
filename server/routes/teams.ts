import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  requireAuth,
  requireWorkspace,
  requireAdmin,
  resolveTeam,
  requireTeamLead,
} from "../middleware/auth";
import {
  getTeam,
  getWorkspaceTeams,
  createTeam,
  getTeamMembers,
  addUserToTeam,
  updateUserTeamRole,
  removeUserFromTeam,
  getUserTeamRole,
  getWorkspaceMember,
  getUser,
  createAuditLog,
} from "../storage";

/** An agent member keeps the one team it was added to, as an editor (decision 0015): these routes leave it alone. */
const isAgent = async (userId: string) => (await getUser(userId))?.kind === "agent";
import { updateTeamInWorkspace, deleteTeamInWorkspace, countTeamInitiativesInWorkspace } from "../storage-scoped";
import { deleteTeamNarratives } from "../edition-pace";
import { TASK_KEY_RE } from "@shared/tasks";
import { db } from "../db";
import { tasks } from "@shared/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import { adoptOpenTasks, ensureCyclesForTeam } from "../lib/tasks/cycles";
import { recomputeInitiativeProgressFromTasks } from "../lib/tasks/storage";
import { teamParentError } from "../lib/teams/parent-guard";
import { requireTeamLimit } from "../lib/billing/tier-guard";

const router = Router({ mergeParams: true });

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createTeamSchema = z.object({
  name: z.string().min(2).max(255),
  description: z.string().optional(),
  parentTeamId: z.string().uuid().optional().nullable(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

const updateTeamSchema = z.object({
  name: z.string().min(2).max(255).optional(),
  description: z.string().optional().nullable(),
  parentTeamId: z.string().uuid().optional().nullable(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  orderIndex: z.number().optional(),
  taskKey: z.string().regex(TASK_KEY_RE).optional(),
  cycleWeeks: z.union([z.literal(1), z.literal(2), z.literal(4)]).nullable().optional(),
  cycleStartDay: z.number().int().min(0).max(6).optional(),
});

const addMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["lead", "editor", "viewer"]).default("editor"),
});

const updateMemberRoleSchema = z.object({
  role: z.enum(["lead", "editor", "viewer"]),
});

// ============================================================================
// TEAM CRUD ROUTES
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/teams
 * List all teams in workspace (tree structure)
 */
router.get("/", requireAuth, requireWorkspace, async (req: Request, res: Response) => {
  try {
    const teamsList = await getWorkspaceTeams(req.workspaceId!);

    // Build tree structure
    const teamsWithMeta = await Promise.all(
      teamsList.map(async (team) => {
        const members = await getTeamMembers(team.id);
        return {
          ...team,
          memberCount: members.length,
        };
      })
    );

    res.json({ success: true, data: { teams: teamsWithMeta } });
  } catch (error) {
    console.error("Get teams error:", error);
    res.status(500).json({ success: false, error: "Failed to get teams" });
  }
});

/**
 * POST /api/workspaces/:workspaceId/teams
 * Create a new team (admin only)
 */
router.post(
  "/",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  requireTeamLimit(),
  async (req: Request, res: Response) => {
    try {
      const validation = createTeamSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const data = validation.data;

      if (data.parentTeamId) {
        const parentError = teamParentError(await getWorkspaceTeams(req.workspaceId!), null, data.parentTeamId);
        if (parentError) return res.status(400).json({ success: false, error: parentError });
      }

      const team = await createTeam({
        workspaceId: req.workspaceId!,
        name: data.name,
        description: data.description,
        parentTeamId: data.parentTeamId ?? undefined,
        color: data.color || "#6366f1",
        isDefault: false,
      });

      // Add creator as team lead
      await addUserToTeam({
        userId: req.user!.id,
        teamId: team.id,
        role: "lead",
        isPrimaryTeam: false,
      });

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_created",
        entityType: "team",
        entityId: team.id,
      });

      res.status(201).json({ success: true, data: { team } });
    } catch (error: any) {
      if (error?.constraint === "team_workspace_name_unique") {
        return res.status(409).json({ success: false, error: "A team with this name already exists" });
      }
      console.error("Create team error:", error);
      res.status(500).json({ success: false, error: "Failed to create team" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/teams/:teamId
 * Get team details + members
 */
router.get(
  "/:teamId",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  async (req: Request, res: Response) => {
    try {
      const team = await getTeam(req.params.teamId as string);
      if (!team || team.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Team not found" });
      }

      const members = await getTeamMembers(team.id);

      res.json({
        success: true,
        data: {
          team,
          members: members.map((m) => ({
            userId: m.user.id,
            email: m.user.email,
            fullName: m.user.fullName,
            avatarUrl: m.user.avatarUrl,
            role: m.teamRole.role,
            isPrimaryTeam: m.teamRole.isPrimaryTeam,
            joinedAt: m.teamRole.createdAt,
          })),
        },
      });
    } catch (error) {
      console.error("Get team error:", error);
      res.status(500).json({ success: false, error: "Failed to get team" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/teams/:teamId
 * Update team (team lead or admin)
 */
router.patch(
  "/:teamId",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  requireTeamLead,
  async (req: Request, res: Response) => {
    try {
      const validation = updateTeamSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const existingTeam = await getTeam(req.params.teamId as string);
      if (!existingTeam || existingTeam.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Team not found" });
      }

      // Don't allow renaming default team
      if (existingTeam.isDefault && validation.data.name && validation.data.name !== existingTeam.name) {
        return res.status(400).json({ success: false, error: "Cannot rename the default team" });
      }

      if (validation.data.parentTeamId) {
        const parentError = teamParentError(
          await getWorkspaceTeams(req.workspaceId!),
          existingTeam.id,
          validation.data.parentTeamId,
        );
        if (parentError) return res.status(400).json({ success: false, error: parentError });
      }

      let team;
      try {
        team = await updateTeamInWorkspace(req.params.teamId as string, req.workspaceId!, validation.data);
      } catch (err: any) {
        // The unique constraint is the source of truth for a duplicate task key.
        if ([err, err?.cause].some((e) => e?.code === "23505" && e?.constraint === "team_workspace_task_key_unique")) {
          return res.status(409).json({ success: false, error: "That task key is already used by another team" });
        }
        throw err;
      }

      // R-D: ensureCyclesForTeam owns the cycle dates; turning cycles off (null) leaves the rows alone.
      const { cycleWeeks, cycleStartDay } = validation.data;
      if (team && (cycleWeeks || (cycleStartDay !== undefined && team.cycleWeeks))) {
        await ensureCyclesForTeam(team.id, req.workspaceId!, new Date());
        if (cycleWeeks && !existingTeam.cycleWeeks) await adoptOpenTasks(team.id, req.workspaceId!);
      }

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_updated",
        entityType: "team",
        entityId: req.params.teamId as string,
        metadata: validation.data,
      });

      res.json({ success: true, data: { team } });
    } catch (error) {
      console.error("Update team error:", error);
      res.status(500).json({ success: false, error: "Failed to update team" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/teams/:teamId
 * Delete team (admin only, not default)
 */
router.delete(
  "/:teamId",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const team = await getTeam(req.params.teamId as string);
      if (!team || team.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Team not found" });
      }

      if (team.isDefault) {
        return res.status(400).json({ success: false, error: "Cannot delete the default team" });
      }

      const owned = await countTeamInitiativesInWorkspace(team.id, req.workspaceId!);
      if (owned > 0) {
        return res.status(409).json({
          success: false,
          error: `${team.name} owns ${owned} initiative${owned === 1 ? "" : "s"}. Move them to another team first.`,
        });
      }

      // D12: the team's tasks cascade away, so the initiatives they linked need their progress recomputed.
      const linked = await db
        .selectDistinct({ id: tasks.initiativeId })
        .from(tasks)
        .where(and(eq(tasks.teamId, team.id), eq(tasks.workspaceId, req.workspaceId!), isNotNull(tasks.initiativeId)));

      await deleteTeamInWorkspace(req.params.teamId as string, req.workspaceId!);
      // shortcut (TD-056): not one transaction with the delete (deleteTeamInWorkspace takes no tx), a crash between leaves stale progress until the next task change.
      for (const { id } of linked) await recomputeInitiativeProgressFromTasks(id!, req.workspaceId!);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_deleted",
        entityType: "team",
        entityId: req.params.teamId as string,
      });

      res.json({ success: true });
      // Ch.5: clean up any orphan team-dashboard narrative rows for this
      // team. Task 1 dropped the surface_entity_id FK on pace_narratives,
      // so cascade-on-team-delete no longer fires; we must clean up
      // explicitly. Fire-and-forget — helper is internally try/catch'd.
      const teamId = req.params.teamId as string;
      Promise.resolve()
        .then(() => deleteTeamNarratives(req.workspaceId!, teamId))
        .catch((err) =>
          console.error("[pace-ch5] deleteTeamNarratives failed", {
            err,
            workspaceId: req.workspaceId,
            teamId,
          }),
        );
    } catch (error) {
      console.error("Delete team error:", error);
      res.status(500).json({ success: false, error: "Failed to delete team" });
    }
  }
);

// ============================================================================
// TEAM MEMBER ROUTES
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/teams/:teamId/members
 * List team members
 */
router.get(
  "/:teamId/members",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  async (req: Request, res: Response) => {
    try {
      const team = await getTeam(req.params.teamId as string);
      if (!team || team.workspaceId !== req.workspaceId) {
        return res.status(404).json({ success: false, error: "Team not found" });
      }

      const members = await getTeamMembers(team.id);

      res.json({
        success: true,
        data: {
          members: members.map((m) => ({
            userId: m.user.id,
            email: m.user.email,
            fullName: m.user.fullName,
            avatarUrl: m.user.avatarUrl,
            kind: m.user.kind,
            role: m.teamRole.role,
            isPrimaryTeam: m.teamRole.isPrimaryTeam,
            joinedAt: m.teamRole.createdAt,
          })),
        },
      });
    } catch (error) {
      console.error("Get team members error:", error);
      res.status(500).json({ success: false, error: "Failed to get team members" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/teams/:teamId/members
 * Add member to team (team lead or admin)
 */
router.post(
  "/:teamId/members",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  requireTeamLead,
  async (req: Request, res: Response) => {
    try {
      const validation = addMemberSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const { userId, role } = validation.data;

      // Verify user is a workspace member
      const wsMember = await getWorkspaceMember(req.workspaceId!, userId);
      if (!wsMember) {
        return res.status(400).json({ success: false, error: "User is not a workspace member" });
      }
      if (await isAgent(userId)) {
        return res.status(404).json({ success: false, error: "User not found" });
      }

      // Check if already in team
      const existing = await getUserTeamRole(userId, req.params.teamId as string);
      if (existing) {
        return res.status(409).json({ success: false, error: "User is already a team member" });
      }

      const teamRole = await addUserToTeam({
        userId,
        teamId: req.params.teamId as string,
        role,
        isPrimaryTeam: false,
      });

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_member_added",
        entityType: "team",
        entityId: req.params.teamId as string,
        metadata: { targetUserId: userId, role },
      });

      res.status(201).json({ success: true, data: { teamRole } });
    } catch (error) {
      console.error("Add team member error:", error);
      res.status(500).json({ success: false, error: "Failed to add team member" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/teams/:teamId/members/:userId
 * Update team member role (team lead or admin)
 */
router.patch(
  "/:teamId/members/:userId",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  requireTeamLead,
  async (req: Request, res: Response) => {
    try {
      const validation = updateMemberRoleSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const userId = req.params.userId as string;
      const existing = await getUserTeamRole(userId, req.params.teamId as string);
      if (!existing || (await isAgent(userId))) {
        return res.status(404).json({ success: false, error: "User is not a team member" });
      }

      const updated = await updateUserTeamRole(
        userId,
        req.params.teamId as string,
        validation.data.role
      );

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_member_role_changed",
        entityType: "team",
        entityId: req.params.teamId as string,
        metadata: { targetUserId: userId, newRole: validation.data.role },
      });

      res.json({ success: true, data: { teamRole: updated } });
    } catch (error) {
      console.error("Update team member role error:", error);
      res.status(500).json({ success: false, error: "Failed to update team member role" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/teams/:teamId/members/:userId
 * Remove member from team (team lead or admin)
 */
router.delete(
  "/:teamId/members/:userId",
  requireAuth,
  requireWorkspace,
  resolveTeam,
  requireTeamLead,
  async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      const existing = await getUserTeamRole(userId, req.params.teamId as string);
      if (!existing || (await isAgent(userId))) {
        return res.status(404).json({ success: false, error: "User is not a team member" });
      }

      await removeUserFromTeam(userId, req.params.teamId as string);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "team_member_removed",
        entityType: "team",
        entityId: req.params.teamId as string,
        metadata: { removedUserId: userId },
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Remove team member error:", error);
      res.status(500).json({ success: false, error: "Failed to remove team member" });
    }
  }
);

export default router;
