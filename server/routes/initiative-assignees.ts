import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import { db } from "../db";
import { initiatives } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import {
  addInitiativeAssignees,
  removeInitiativeAssignees,
  getInitiativeAssignees,
} from "../lib/initiatives/assignees";
import { canEditInitiative } from "../lib/initiatives/can-edit";
import { notifyInitiativeAssigned } from "../lib/notifications/assignment";
import { findNonWorkspaceMembers } from "../lib/workspace/validate-members";
import { createAuditLog } from "../storage";

const router = Router({ mergeParams: true });

const addBodySchema = z.object({
  userIds: z.array(z.string().uuid()).min(1),
});

/**
 * GET /api/workspaces/:workspaceId/initiatives/:initiativeId/assignees
 * Any workspace member can read.
 */
router.get(
  "/:initiativeId/assignees",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const workspaceId = req.workspaceId!;

      const [initiative] = await db
        .select({ id: initiatives.id })
        .from(initiatives)
        .where(
          and(
            eq(initiatives.id, initiativeId),
            eq(initiatives.workspaceId, workspaceId)
          )
        );
      if (!initiative) {
        return res.status(404).json({ success: false, error: "Not found" });
      }

      const assignees = await getInitiativeAssignees(initiativeId);
      return res.json({ success: true, data: { assignees } });
    } catch (error) {
      console.error("List initiative assignees error:", error);
      return res
        .status(500)
        .json({ success: false, error: "Failed to list assignees" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/initiatives/:initiativeId/assignees
 * Adds assignees. Requires canEditInitiative (team-membership gated).
 * De-duplicates via onConflictDoNothing; only truly-new assignees are notified
 * and logged.
 */
router.post(
  "/:initiativeId/assignees",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const workspaceId = req.workspaceId!;

      const parsed = addBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ success: false, error: parsed.error.message });
      }

      const [initiative] = await db
        .select({ id: initiatives.id })
        .from(initiatives)
        .where(
          and(
            eq(initiatives.id, initiativeId),
            eq(initiatives.workspaceId, workspaceId)
          )
        );
      if (!initiative) {
        return res.status(404).json({ success: false, error: "Not found" });
      }

      // Pure self-assignment (e.g. "Assign me" on a cross-team initiative) is
      // allowed without full edit permission — workspace membership is already
      // enforced by requireWorkspace. Any mix of self + others, or others only,
      // still requires canEditInitiative.
      const isPureSelfAssignment =
        parsed.data.userIds.length === 1 &&
        parsed.data.userIds[0] === req.user!.id;

      if (!isPureSelfAssignment) {
        const allowed = await canEditInitiative(
          req.user!.id,
          workspaceId,
          initiativeId
        );
        if (!allowed) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
      }

      // Reject any userId that isn't actually a member of this workspace.
      // Without this check, an admin could assign a user from another workspace,
      // who would then receive a notification revealing the initiative title.
      const nonMembers = await findNonWorkspaceMembers(
        workspaceId,
        parsed.data.userIds
      );
      if (nonMembers.length > 0) {
        return res.status(400).json({
          success: false,
          error: "One or more users are not members of this workspace",
        });
      }

      const current = await getInitiativeAssignees(initiativeId);
      const currentIds = new Set(current.map((a) => a.userId));
      const trulyNew = parsed.data.userIds.filter((id) => !currentIds.has(id));

      await addInitiativeAssignees(
        initiativeId,
        parsed.data.userIds,
        req.user!.id
      );

      if (trulyNew.length > 0) {
        await notifyInitiativeAssigned({
          initiativeId,
          addedUserIds: trulyNew,
          assignerName: req.user!.fullName || req.user!.email,
        });

        await createAuditLog({
          workspaceId,
          userId: req.user!.id,
          action: "initiative_assignee_changed",
          entityType: "initiative",
          entityId: initiativeId,
          metadata: { addedUserIds: trulyNew, removedUserIds: [] },
        });
      }

      const assignees = await getInitiativeAssignees(initiativeId);
      return res.json({ success: true, data: { assignees } });
    } catch (error) {
      console.error("Add initiative assignees error:", error);
      return res
        .status(500)
        .json({ success: false, error: "Failed to add assignees" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/initiatives/:initiativeId/assignees/:userId
 * Removes a single assignee. Requires canEditInitiative.
 */
router.delete(
  "/:initiativeId/assignees/:userId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;
      const targetUserId = req.params.userId as string;
      const workspaceId = req.workspaceId!;

      const [initiative] = await db
        .select({ id: initiatives.id })
        .from(initiatives)
        .where(
          and(
            eq(initiatives.id, initiativeId),
            eq(initiatives.workspaceId, workspaceId)
          )
        );
      if (!initiative) {
        return res.status(404).json({ success: false, error: "Not found" });
      }

      // A user can always remove themselves from the assignees list (basic
      // agency). Workspace membership is guaranteed by requireWorkspace, and
      // the audit log still records the self-removal.
      const isSelf = targetUserId === req.user!.id;
      if (!isSelf) {
        const allowed = await canEditInitiative(
          req.user!.id,
          workspaceId,
          initiativeId
        );
        if (!allowed) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
      }

      await removeInitiativeAssignees(initiativeId, [targetUserId]);

      await createAuditLog({
        workspaceId,
        userId: req.user!.id,
        action: "initiative_assignee_changed",
        entityType: "initiative",
        entityId: initiativeId,
        metadata: { addedUserIds: [], removedUserIds: [targetUserId] },
      });

      const assignees = await getInitiativeAssignees(initiativeId);
      return res.json({ success: true, data: { assignees } });
    } catch (error) {
      console.error("Remove initiative assignee error:", error);
      return res
        .status(500)
        .json({ success: false, error: "Failed to remove assignee" });
    }
  }
);

export default router;
