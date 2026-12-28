import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import { db } from "../db";
import { initiatives, initiativeDependencies } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import {
  getWorkspaceInitiativeDependencies,
  createInitiativeDependency,
  deleteInitiativeDependency,
} from "../storage";
import { canEditInitiative } from "../lib/initiatives/can-edit";

const router = Router({ mergeParams: true });

/**
 * GET /api/workspaces/:workspaceId/initiative-dependencies
 * Returns all initiative dependency edges for the workspace.
 * Any authenticated workspace member can read.
 */
router.get(
  "/initiative-dependencies",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const deps = await getWorkspaceInitiativeDependencies(workspaceId);
      return res.json({ success: true, data: deps });
    } catch (error) {
      console.error("GET /initiative-dependencies error:", error);
      return res.status(500).json({ success: false, error: "Failed to load dependencies" });
    }
  }
);

const createBodySchema = z.object({
  fromInitiativeId: z.string().uuid(),
});

/**
 * POST /api/workspaces/:workspaceId/initiatives/:initiativeId/dependencies
 * Body: { fromInitiativeId }
 *
 * Creates the edge: fromInitiativeId → initiativeId (toInitiativeId).
 * Read as: "initiativeId is blocked by fromInitiativeId".
 *
 * Permission check on the to-side (initiativeId). Server performs self-link
 * guard + BFS cycle check inside createInitiativeDependency.
 */
router.post(
  "/initiatives/:initiativeId/dependencies",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const parsed = createBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: parsed.error.message });
    }

    const workspaceId = req.workspaceId!;
    const initiativeId = req.params.initiativeId as string;

    // Both ends must be this workspace's: another workspace's initiative reads
    // as a missing one.
    const fromInitiativeId = parsed.data.fromInitiativeId;
    const found = await db
      .select({ id: initiatives.id })
      .from(initiatives)
      .where(and(inArray(initiatives.id, [initiativeId, fromInitiativeId]), eq(initiatives.workspaceId, workspaceId)));
    if (!found.some((r) => r.id === initiativeId) || !found.some((r) => r.id === fromInitiativeId)) {
      return res.status(404).json({ success: false, error: "Initiative not found" });
    }

    // Permission check on the to-side
    const allowed = await canEditInitiative(req.user!.id, workspaceId, initiativeId);
    if (!allowed) {
      return res.status(403).json({ success: false, error: "You don't have permission to edit this initiative" });
    }

    try {
      const dep = await createInitiativeDependency(workspaceId, fromInitiativeId, initiativeId, req.user!.id);
      return res.json({ success: true, data: dep });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to create dependency";
      return res.status(400).json({ success: false, error: msg });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/initiatives/:initiativeId/dependencies/:depId
 * Removes a dependency edge. Requires canEditInitiative on the to-side initiative.
 */
router.delete(
  "/initiatives/:initiativeId/dependencies/:depId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const workspaceId = req.workspaceId!;
    const initiativeId = req.params.initiativeId as string;
    const depId = req.params.depId as string;

    // Verify the dep belongs to this workspace and that its to-side matches the URL path
    const [existing] = await db
      .select({
        id: initiativeDependencies.id,
        toInitiativeId: initiativeDependencies.toInitiativeId,
      })
      .from(initiativeDependencies)
      .where(and(eq(initiativeDependencies.id, depId), eq(initiativeDependencies.workspaceId, workspaceId)));

    if (!existing || existing.toInitiativeId !== initiativeId) {
      return res.status(404).json({ success: false, error: "Dependency not found" });
    }

    // Permission check on the to-side
    const allowed = await canEditInitiative(req.user!.id, workspaceId, initiativeId);
    if (!allowed) {
      return res.status(403).json({ success: false, error: "You don't have permission to edit this initiative" });
    }

    try {
      await deleteInitiativeDependency(depId, workspaceId, req.user!.id);
      return res.json({ success: true });
    } catch (error) {
      console.error("DELETE initiative dependency error:", error);
      return res.status(500).json({ success: false, error: "Failed to delete dependency" });
    }
  }
);

export default router;
