import { Router, Request, Response } from "express";
import { escapeHtml } from "../lib/escape-html";
import { z } from "zod";
import { BRAND } from "@shared/brand";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import {
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getNotificationPreferences,
  updateNotificationPreferences,
  createNotification,
  getUser,
} from "../storage";
import { getKeyResultInWorkspace, getInitiativeInWorkspace } from "../storage-scoped";
import { db } from "../db";
import { notificationPreferences, users } from "@shared/schema";
import { and, eq } from "drizzle-orm";

const router = Router();

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const updatePreferencesSchema = z.object({
  emailEnabled: z.boolean().optional(),
  pushEnabled: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  digestFrequency: z.enum(["realtime", "daily", "weekly"]).optional(),
  checkinReminders: z.boolean().optional(),
  atRiskAlerts: z.boolean().optional(),
  teamUpdates: z.boolean().optional(),
  mentionAlerts: z.boolean().optional(),
});

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/notifications
 * Get notifications for current user
 */
router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const { unreadOnly, limit = "50", offset = "0" } = req.query;

    const notifications = await getUserNotifications(req.user!.id, {
      unreadOnly: unreadOnly === "true",
      limit: Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50)),
      offset: Math.max(0, parseInt(offset as string, 10) || 0),
    });

    // Count unread
    const unreadCount = notifications.filter((n) => !n.isRead).length;

    res.json({
      success: true,
      data: {
        notifications,
        unreadCount,
        hasMore: notifications.length === parseInt(limit as string, 10),
      },
    });
  } catch (error) {
    console.error("Get notifications error:", error);
    res.status(500).json({ success: false, error: "Failed to get notifications" });
  }
});

/**
 * PATCH /api/notifications/:notificationId/read
 * Mark a notification as read
 */
router.patch(
  "/:notificationId/read",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const notificationId = req.params.notificationId as string;
      await markNotificationRead(notificationId, req.user!.id);
      res.json({ success: true });
    } catch (error) {
      console.error("Mark notification read error:", error);
      res.status(500).json({ success: false, error: "Failed to mark notification as read" });
    }
  }
);

/**
 * POST /api/notifications/mark-all-read
 * Mark all notifications as read
 */
router.post(
  "/mark-all-read",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.headers["x-workspace-id"] as string | undefined;
      await markAllNotificationsRead(req.user!.id, workspaceId);
      res.json({ success: true });
    } catch (error) {
      console.error("Mark all read error:", error);
      res.status(500).json({ success: false, error: "Failed to mark notifications as read" });
    }
  }
);

/**
 * GET /api/notifications/preferences
 * Get notification preferences for current user
 */
router.get(
  "/preferences",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const preferences = await getNotificationPreferences(req.user!.id);
      res.json({ success: true, data: { preferences } });
    } catch (error) {
      console.error("Get preferences error:", error);
      res.status(500).json({ success: false, error: "Failed to get notification preferences" });
    }
  }
);

/**
 * PATCH /api/notifications/preferences
 * Update notification preferences
 */
router.patch(
  "/preferences",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const validation = updatePreferencesSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const preferences = await updateNotificationPreferences(
        req.user!.id,
        validation.data
      );
      res.json({ success: true, data: { preferences } });
    } catch (error) {
      console.error("Update preferences error:", error);
      res.status(500).json({ success: false, error: "Failed to update notification preferences" });
    }
  }
);

/**
 * GET /api/notifications/preferences/all
 * Get per-type notification preferences for current user
 */
router.get(
  "/preferences/all",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const prefs = await db
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, req.user!.id));

      res.json({ success: true, data: { preferences: prefs } });
    } catch (error) {
      console.error("Get per-type preferences error:", error);
      res.status(500).json({ success: false, error: "Failed to get notification preferences" });
    }
  }
);

const updatePerTypeSchema = z.object({
  emailEnabled: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  frequency: z.enum(["realtime", "daily", "weekly"]).optional(),
});

/**
 * PATCH /api/notifications/preferences/:type
 * Update notification preference for a specific type
 */
router.patch(
  "/preferences/:type",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const notificationType = req.params.type as string;
      const validation = updatePerTypeSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const updates = validation.data;

      await db
        .insert(notificationPreferences)
        .values({
          userId: req.user!.id,
          notificationType: notificationType as any,
          emailEnabled: updates.emailEnabled ?? true,
          inAppEnabled: updates.inAppEnabled ?? true,
          frequency: updates.frequency ?? "realtime",
        })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.userId,
            notificationPreferences.notificationType,
          ],
          set: {
            ...(updates.emailEnabled !== undefined && { emailEnabled: updates.emailEnabled }),
            ...(updates.inAppEnabled !== undefined && { inAppEnabled: updates.inAppEnabled }),
            ...(updates.frequency !== undefined && { frequency: updates.frequency }),
          },
        });

      // Fetch updated preference
      const result = await db
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, req.user!.id),
            eq(notificationPreferences.notificationType, notificationType as any),
          )
        )
        .limit(1);

      res.json({ success: true, data: { preference: result[0] } });
    } catch (error) {
      console.error("Update per-type preference error:", error);
      res.status(500).json({ success: false, error: "Failed to update notification preference" });
    }
  }
);

/**
 * POST /api/notifications/request-checkin/:keyResultId
 * Send a check-in reminder notification to the KR owner
 */
router.post(
  "/request-checkin/:keyResultId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const keyResultId = req.params.keyResultId as string;

      const kr = await getKeyResultInWorkspace(keyResultId, req.workspaceId!);
      if (!kr) {
        return res.status(404).json({ success: false, error: "Key Result not found" });
      }

      if (!kr.ownerId) {
        return res.status(400).json({ success: false, error: "Key Result has no owner assigned" });
      }

      // Look up requester name for the notification message
      const requester = await db
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, req.user!.id))
        .limit(1);
      const requesterName = requester[0]?.fullName ?? "A teammate";

      await createNotification({
        workspaceId: req.workspaceId!,
        userId: kr.ownerId,
        type: "checkin_reminder",
        title: "Check-in requested",
        message: `${requesterName} requested a check-in on "${kr.title}".`,
        relatedEntityType: "key_result",
        relatedEntityId: kr.id,
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Request check-in error:", error);
      res.status(500).json({ success: false, error: "Failed to send check-in request" });
    }
  }
);

/**
 * POST /api/notifications/request-initiative-update/:initiativeId
 * Send a status update request notification to the initiative owner
 */
router.post(
  "/request-initiative-update/:initiativeId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const initiativeId = req.params.initiativeId as string;

      const initiative = await getInitiativeInWorkspace(initiativeId, req.workspaceId!);
      if (!initiative) {
        return res.status(404).json({ success: false, error: "Initiative not found" });
      }

      if (!initiative.ownerId) {
        return res.status(400).json({ success: false, error: "Initiative has no owner assigned" });
      }

      // Look up requester name
      const requester = await db
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, req.user!.id))
        .limit(1);
      const requesterName = requester[0]?.fullName ?? "A teammate";

      // Create in-app notification for the initiative owner
      await createNotification({
        workspaceId: req.workspaceId!,
        userId: initiative.ownerId,
        type: "assignment",
        title: "Initiative update requested",
        message: `${requesterName} is requesting a status update on the blocked initiative "${initiative.title}".`,
        relatedEntityType: "initiative",
        relatedEntityId: initiative.id,
      });

      // Send email to the owner
      const owner = await getUser(initiative.ownerId);
      if (owner?.email) {
        const { sendEmail } = await import("../lib/email");
        await sendEmail(
          owner.email,
          `Status update requested: ${initiative.title}`,
          `<div style="font-family: sans-serif; color: #e4e4e7; background: #0a0a12; padding: 32px; border-radius: 8px;">
            <h2 style="color: #fff; margin-top: 0;">Initiative Update Requested</h2>
            <p>${escapeHtml(requesterName)} is requesting a status update on the blocked initiative:</p>
            <div style="background: #18181b; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; padding: 16px; margin: 16px 0;">
              <strong style="color: #fff;">${escapeHtml(initiative.title)}</strong>
              ${initiative.description ? `<p style="margin: 8px 0 0; color: #a1a1aa;">${escapeHtml(initiative.description)}</p>` : ""}
            </div>
            <p style="color: #a1a1aa;">Please review and update the status of this initiative in ${BRAND.name}.</p>
          </div>`
        );
      }

      res.json({ success: true });
    } catch (error) {
      console.error("Request initiative update error:", error);
      res.status(500).json({ success: false, error: "Failed to send update request" });
    }
  }
);

export default router;
