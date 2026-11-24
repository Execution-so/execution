/**
 * Privacy & Data — user-facing audit and control surface for Focus Drift tagging.
 *
 * Mounted at /api/privacy by server/routes.ts. Auth required (no workspace header
 * needed — the user owns their tagged messages across all workspaces, scoped to
 * conversations they participated in).
 */

import { Router, Request, Response } from "express";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";
import { pulseConversations, pulseMessages } from "@shared/schema";
import { and, desc, eq, sql } from "drizzle-orm";

const router = Router({ mergeParams: true });
router.use(requireAuth);

// ============================================================================
// GET /pace-tags — paginated list of the requesting user's tagged messages
// ============================================================================
router.get("/pace-tags", async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Number(req.query.offset) || 0;

    const rows = await db
      .select({
        id: pulseMessages.id,
        content: pulseMessages.content,
        metadata: pulseMessages.metadata,
        createdAt: pulseMessages.createdAt,
        conversationId: pulseMessages.conversationId,
        workspaceId: pulseConversations.workspaceId,
      })
      .from(pulseMessages)
      .innerJoin(pulseConversations, eq(pulseMessages.conversationId, pulseConversations.id))
      .where(
        and(
          eq(pulseConversations.userId, userId),
          eq(pulseMessages.role, "user"),
          sql`${pulseMessages.metadata} ? 'tags'`
        )
      )
      .orderBy(desc(pulseMessages.createdAt))
      .limit(limit)
      .offset(offset);

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error("Error listing pace tags:", error);
    res.status(500).json({ success: false, error: "Failed to list tagged messages" });
  }
});

// ============================================================================
// POST /pace-tags/export — return the user's tagged messages as a JSON download
// ============================================================================
router.post("/pace-tags/export", async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const rows = await db
      .select({
        id: pulseMessages.id,
        content: pulseMessages.content,
        metadata: pulseMessages.metadata,
        createdAt: pulseMessages.createdAt,
        conversationId: pulseMessages.conversationId,
        workspaceId: pulseConversations.workspaceId,
      })
      .from(pulseMessages)
      .innerJoin(pulseConversations, eq(pulseMessages.conversationId, pulseConversations.id))
      .where(
        and(
          eq(pulseConversations.userId, userId),
          eq(pulseMessages.role, "user"),
          sql`${pulseMessages.metadata} ? 'tags'`
        )
      )
      .orderBy(desc(pulseMessages.createdAt));

    res.setHeader("Content-Type", "application/json");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="pace-tags-${new Date().toISOString().split("T")[0]}.json"`
    );
    res.json({
      exportedAt: new Date().toISOString(),
      userId,
      messageCount: rows.length,
      messages: rows,
    });
  } catch (error) {
    console.error("Error exporting pace tags:", error);
    res.status(500).json({ success: false, error: "Failed to export tagged messages" });
  }
});

// ============================================================================
// DELETE /pace-tags — strip metadata.tags from all of the user's pulse messages
// ============================================================================
router.delete("/pace-tags", async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    // Find conversation ids owned by this user, then strip the 'tags' key from
    // each message's jsonb metadata. The message itself is preserved — only the
    // tagging is removed.
    const result = await db.execute(sql`
      UPDATE pulse_messages
      SET metadata = metadata - 'tags'
      WHERE conversation_id IN (
        SELECT id FROM pulse_conversations WHERE user_id = ${userId}
      )
      AND metadata ? 'tags'
    `);

    res.json({ success: true, data: { rowsAffected: result.rowCount ?? 0 } });
  } catch (error) {
    console.error("Error deleting pace tags:", error);
    res.status(500).json({ success: false, error: "Failed to delete tagged messages" });
  }
});

export default router;
