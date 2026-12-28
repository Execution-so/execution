import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace, requireOwner, requireAdmin } from "../middleware/auth";
import { db } from "../db";
import {
  users,
  workspaces,
  workspaceMembers,
  plans,
  objectives,
  keyResults,
  initiatives,
  workspaceAiUsage,
  aiRequestLogs,
} from "@shared/schema";
import { eq, desc, count, and } from "drizzle-orm";
import { getWorkspace, updateWorkspace, createAuditLog, getWorkspaceAIUsage } from "../storage";
import { utcMonthKey } from "../lib/utc-month";

const router = Router();

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const updateAIQuotaSchema = z.object({
  quotaLimit: z.number().min(0),
});

// ============================================================================
// WORKSPACE ADMIN ROUTES
// ============================================================================

/**
 * GET /api/admin/workspace/:workspaceId/stats
 * Get workspace statistics (admin dashboard)
 */
router.get(
  "/workspace/:workspaceId/stats",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;

      // Get counts in parallel
      const [
        memberCount,
        planCount,
        objectiveCount,
        krCount,
        initiativeCount,
      ] = await Promise.all([
        db
          .select({ count: count() })
          .from(workspaceMembers)
          .where(eq(workspaceMembers.workspaceId, workspaceId)),
        db
          .select({ count: count() })
          .from(plans)
          .where(eq(plans.workspaceId, workspaceId)),
        db
          .select({ count: count() })
          .from(objectives)
          .innerJoin(plans, eq(objectives.planId, plans.id))
          .where(eq(plans.workspaceId, workspaceId)),
        db
          .select({ count: count() })
          .from(keyResults)
          .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
          .innerJoin(plans, eq(objectives.planId, plans.id))
          .where(eq(plans.workspaceId, workspaceId)),
        db
          .select({ count: count() })
          .from(initiatives)
          .where(eq(initiatives.workspaceId, workspaceId)),
      ]);

      // This month's AI usage. The table holds one row per month, so an
      // unfiltered read returned whichever month the database gave first.
      const aiUsage = await getWorkspaceAIUsage(workspaceId);

      res.json({
        success: true,
        data: {
          stats: {
            members: memberCount[0]?.count || 0,
            plans: planCount[0]?.count || 0,
            objectives: objectiveCount[0]?.count || 0,
            keyResults: krCount[0]?.count || 0,
            initiatives: initiativeCount[0]?.count || 0,
          },
          aiUsage,
        },
      });
    } catch (error) {
      console.error("Get workspace stats error:", error);
      res.status(500).json({ success: false, error: "Failed to get workspace statistics" });
    }
  }
);

// The audit log's read is paid code: server/routes/audit-log.ts, mounted by
// registerEditionRoutes. Audit rows are still written from the free code.

/**
 * GET /api/admin/workspace/:workspaceId/ai-request-logs
 * Get paginated AI request logs with user info
 */
router.get(
  "/workspace/:workspaceId/ai-request-logs",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { limit = "20", offset = "0" } = req.query;

      const logs = await db
        .select({
          log: aiRequestLogs,
          user: {
            id: users.id,
            fullName: users.fullName,
            email: users.email,
          },
        })
        .from(aiRequestLogs)
        .leftJoin(users, eq(aiRequestLogs.userId, users.id))
        .where(eq(aiRequestLogs.workspaceId, req.workspaceId!))
        .orderBy(desc(aiRequestLogs.createdAt))
        .limit(parseInt(limit as string, 10))
        .offset(parseInt(offset as string, 10));

      res.json({
        success: true,
        data: {
          logs: logs.map((l) => ({
            ...l.log,
            user: l.user,
          })),
        },
      });
    } catch (error) {
      console.error("Get AI request logs error:", error);
      res.status(500).json({ success: false, error: "Failed to get AI request logs" });
    }
  }
);

/**
 * PATCH /api/admin/workspace/:workspaceId/ai-quota
 * Update AI quota for workspace (owner only)
 */
router.patch(
  "/workspace/:workspaceId/ai-quota",
  requireAuth,
  requireWorkspace,
  requireOwner,
  async (req: Request, res: Response) => {
    try {
      const validation = updateAIQuotaSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      await db
        .update(workspaceAiUsage)
        .set({ quotaLimit: validation.data.quotaLimit })
        .where(eq(workspaceAiUsage.workspaceId, req.workspaceId!));

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "ai_quota_updated",
        metadata: { newQuota: validation.data.quotaLimit },
      });

      res.json({ success: true, quotaLimit: validation.data.quotaLimit });
    } catch (error) {
      console.error("Update AI quota error:", error);
      res.status(500).json({ success: false, error: "Failed to update AI quota" });
    }
  }
);

/**
 * POST /api/admin/workspace/:workspaceId/reset-ai-usage
 * Reset AI usage counters (owner only, for billing period reset)
 */
router.post(
  "/workspace/:workspaceId/reset-ai-usage",
  requireAuth,
  requireWorkspace,
  requireOwner,
  async (req: Request, res: Response) => {
    try {
      // This month's row only. Moving every row to this month broke the
      // one-row-per-month rule as soon as a workspace had two months of usage.
      await db
        .update(workspaceAiUsage)
        .set({
          haikuTokensUsed: 0,
          sonnetTokensUsed: 0,
          totalWeightedTokens: 0,
        })
        .where(and(eq(workspaceAiUsage.workspaceId, req.workspaceId!), eq(workspaceAiUsage.month, utcMonthKey())));

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "ai_usage_reset",
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Reset AI usage error:", error);
      res.status(500).json({ success: false, error: "Failed to reset AI usage" });
    }
  }
);

/**
 * DELETE /api/admin/workspace/:workspaceId
 * Delete workspace (owner only)
 */
router.delete(
  "/workspace/:workspaceId",
  requireAuth,
  requireWorkspace,
  requireOwner,
  async (req: Request, res: Response) => {
    try {
      // A workspace that still pays keeps renewing in Stripe: cancel first (D17).
      const { isLiveStatus } = await import("../lib/billing/trial-manager");
      if (isLiveStatus((await getWorkspace(req.workspaceId!))?.stripeSubscriptionStatus)) {
        return res.status(409).json({ success: false, code: "HAS_SUBSCRIPTION", error: "Cancel the plan in Billing first." });
      }
      // Soft delete by marking as archived
      // In a real system, you might want a more thorough deletion process
      await updateWorkspace(req.workspaceId!, {
        // Mark name to indicate deletion
        name: `[DELETED] ${(await getWorkspace(req.workspaceId!))?.name}`,
      });

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "workspace_deleted",
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Delete workspace error:", error);
      res.status(500).json({ success: false, error: "Failed to delete workspace" });
    }
  }
);

export default router;
