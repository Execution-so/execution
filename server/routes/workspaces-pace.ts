import { Router, Request, Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { workspaces } from "@shared/schema";
import {
  requireAuth,
  requireWorkspace,
  requireAdmin,
} from "../middleware/auth";

const router = Router({ mergeParams: true });

const bodySchema = z.object({ paceEnabled: z.boolean() });

/**
 * PATCH /api/workspaces/:workspaceId/pace-enabled
 *
 * Workspace-level Pace kill switch. Owner/admin only.
 * Setting to false:
 *   - Causes Pace chat + agent action proposal endpoints to return
 *     403 PACE_DISABLED via the requireWorkspacePaceEnabled middleware.
 *   - Skips proactive Pace insight generation in monitoring.ts.
 *   - Suppresses pace_insight / pace_urgent email digests.
 *
 * Conversation history endpoints stay open so users can still see
 * past chats when Pace is off.
 */
router.patch(
  "/:workspaceId/pace-enabled",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, error: "paceEnabled must be a boolean" });
    }

    await db
      .update(workspaces)
      .set({ paceEnabled: parsed.data.paceEnabled, updatedAt: new Date() })
      .where(eq(workspaces.id, String(req.params.workspaceId)));

    return res.json({ success: true });
  },
);

export default router;
