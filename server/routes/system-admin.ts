import { Router, Request, Response } from "express";
import { BRAND, BRAND_SLUG } from "@shared/brand";
import { requireAuth, requireSystemAdmin } from "../middleware/auth";
import {
  getPlatformStats,
  getBetaApplicationStats,
  getAllBetaApplications,
  updateBetaApplication,
  getAllPlatformUsers,
  softDeleteUser,
  getAllBetaFeedback,
  createAuditLog,
  getUser,
} from "../storage";
import { sendEmail } from "../lib/email";
import { aggregateReadGaps } from "../lib/onboarding/gap-store";
import { listCatalogHealth } from "../lib/integrations/catalog/catalog-health";
import { ingestSignalsForWorkspace } from "../lib/signals/ingest";
import { runRefreshExplore } from "../lib/integrations/refresh-explore/orchestrator";
import { isSignalFabricEnabled } from "../lib/signals/signal-fabric-flag";
import { renderBetaApprovalEmail } from "../lib/email-templates";
import { db } from "../db";
import { workspaces, workspaceMembers, users, waitlistSignups } from "@shared/schema";
import { eq, desc, count as sqlCount, ilike } from "drizzle-orm";

const APP_URL = process.env.APP_URL || "http://localhost:3000";

const router = Router();

// All routes require system admin
router.use(requireAuth, requireSystemAdmin);

/**
 * GET /api/system-admin/stats
 * Platform stats + beta application stats
 */
router.get("/stats", async (req: Request, res: Response) => {
  try {
    const [platformStats, betaStats] = await Promise.all([
      getPlatformStats(),
      getBetaApplicationStats(),
    ]);

    res.json({ success: true, data: { platformStats, betaStats } });
  } catch (error) {
    console.error("Get system admin stats error:", error);
    res.status(500).json({ success: false, error: "Failed to get stats" });
  }
});

/**
 * GET /api/system-admin/beta-applications
 * Paginated beta applications list
 */
router.get("/beta-applications", async (req: Request, res: Response) => {
  try {
    const { status, limit = "50", offset = "0" } = req.query;

    const applications = await getAllBetaApplications({
      status: typeof status === "string" ? status : undefined,
      limit: parseInt(limit as string, 10),
      offset: parseInt(offset as string, 10),
    });

    res.json({
      success: true,
      data: {
        applications: applications.map((a) => ({
          ...a.application,
          reviewer: a.reviewer,
        })),
      },
    });
  } catch (error) {
    console.error("Get beta applications error:", error);
    res.status(500).json({ success: false, error: "Failed to get beta applications" });
  }
});

/**
 * PATCH /api/system-admin/beta-applications/:id/approve
 * Approve a beta application and send approval email
 */
router.patch("/beta-applications/:id/approve", async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { adminNotes } = req.body;

    const updated = await updateBetaApplication(id, {
      status: "approved",
      reviewedByUserId: req.user!.id,
      reviewedAt: new Date(),
      adminNotes: adminNotes || null,
    });

    if (!updated) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }

    // Send approval email
    const signupUrl = `${APP_URL}/signup?email=${encodeURIComponent(updated.email)}&approved=true`;
    sendEmail(
      updated.email,
      `Welcome to ${BRAND.name} Beta!`,
      renderBetaApprovalEmail({
        email: updated.email,
        companyName: updated.companyName,
        signupUrl,
      }),
    );

    await createAuditLog({
      userId: req.user!.id,
      action: "beta_application_approved",
      entityType: "beta_application",
      entityId: id,
      metadata: { email: updated.email, companyName: updated.companyName },
    });

    res.json({ success: true, application: updated });
  } catch (error) {
    console.error("Approve beta application error:", error);
    res.status(500).json({ success: false, error: "Failed to approve application" });
  }
});

/**
 * PATCH /api/system-admin/beta-applications/:id/reject
 * Reject a beta application
 */
router.patch("/beta-applications/:id/reject", async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { adminNotes } = req.body;

    const updated = await updateBetaApplication(id, {
      status: "rejected",
      reviewedByUserId: req.user!.id,
      reviewedAt: new Date(),
      adminNotes: adminNotes || null,
    });

    if (!updated) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }

    await createAuditLog({
      userId: req.user!.id,
      action: "beta_application_rejected",
      entityType: "beta_application",
      entityId: id,
      metadata: { email: updated.email },
    });

    res.json({ success: true, application: updated });
  } catch (error) {
    console.error("Reject beta application error:", error);
    res.status(500).json({ success: false, error: "Failed to reject application" });
  }
});

/**
 * GET /api/system-admin/users
 * All platform users (search, status filter)
 */
router.get("/users", async (req: Request, res: Response) => {
  try {
    const { status, search, limit = "50", offset = "0" } = req.query;

    const platformUsers = await getAllPlatformUsers({
      status: typeof status === "string" ? status : undefined,
      search: typeof search === "string" ? search : undefined,
      limit: parseInt(limit as string, 10),
      offset: parseInt(offset as string, 10),
    });

    res.json({ success: true, data: { users: platformUsers } });
  } catch (error) {
    console.error("Get platform users error:", error);
    res.status(500).json({ success: false, error: "Failed to get users" });
  }
});

/**
 * DELETE /api/system-admin/users/:userId
 * Soft delete a user (anonymize data)
 */
router.delete("/users/:userId", async (req: Request, res: Response) => {
  try {
    const userId = req.params.userId as string;

    // Prevent self-delete
    if (userId === req.user!.id) {
      return res.status(400).json({ success: false, error: "Cannot delete your own account" });
    }

    // Prevent deleting other system admins
    const targetUser = await getUser(userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    if (targetUser.isSystemAdmin) {
      return res.status(403).json({ success: false, error: "Cannot delete a system admin" });
    }

    await softDeleteUser(userId);

    await createAuditLog({
      userId: req.user!.id,
      action: "user_soft_deleted",
      entityType: "user",
      entityId: userId,
      metadata: { deletedEmail: targetUser.email },
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Soft delete user error:", error);
    res.status(500).json({ success: false, error: "Failed to delete user" });
  }
});

/**
 * GET /api/system-admin/beta-feedback
 * All feedback across workspaces
 */
router.get("/beta-feedback", async (req: Request, res: Response) => {
  try {
    const { limit = "50", offset = "0" } = req.query;

    const feedback = await getAllBetaFeedback({
      limit: parseInt(limit as string, 10),
      offset: parseInt(offset as string, 10),
    });

    res.json({
      success: true,
      data: {
        feedback: feedback.map((f) => ({
          ...f.feedback,
          user: f.user,
          workspace: f.workspace,
        })),
      },
    });
  } catch (error) {
    console.error("Get beta feedback error:", error);
    res.status(500).json({ success: false, error: "Failed to get feedback" });
  }
});

/**
 * GET /api/system-admin/workspaces
 * List all workspaces with usage data
 */
router.get("/workspaces", async (req: Request, res: Response) => {
  try {
    const allWorkspaces = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        plan: workspaces.plan,
        subscriptionTier: workspaces.subscriptionTier,
        monthlyTokenBudget: workspaces.monthlyTokenBudget,
        monthlyTokensUsed: workspaces.monthlyTokensUsed,
        trialEndsAt: workspaces.trialEndsAt,
        trialConverted: workspaces.trialConverted,
        stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
        createdAt: workspaces.createdAt,
      })
      .from(workspaces)
      .orderBy(desc(workspaces.createdAt));
    const { isWorkspaceLocked } = await import("../lib/billing/trial-manager");
    const { isSelfHosted } = await import("../lib/billing/tier-config");

    // Get member counts and owner info
    const enriched = await Promise.all(
      allWorkspaces.map(async (ws) => {
        const members = await db
          .select({
            userId: workspaceMembers.userId,
            role: workspaceMembers.role,
          })
          .from(workspaceMembers)
          .where(eq(workspaceMembers.workspaceId, ws.id));

        const owner = members.find((m) => m.role === "owner");
        let ownerEmail = null;
        if (owner) {
          const [ownerUser] = await db
            .select({ email: users.email, fullName: users.fullName })
            .from(users)
            .where(eq(users.id, owner.userId))
            .limit(1);
          ownerEmail = ownerUser?.email || null;
        }

        const now = new Date();
        return {
          ...ws,
          locked: isWorkspaceLocked(ws, now),
          isTrialing: !isSelfHosted() && !!(ws.trialEndsAt && new Date(ws.trialEndsAt) > now && !ws.trialConverted),
          memberCount: members.length,
          ownerEmail,
          usagePercent: (ws.monthlyTokenBudget ?? 0) > 0
            ? Math.round(((ws.monthlyTokensUsed ?? 0) / (ws.monthlyTokenBudget ?? 1)) * 100)
            : 0,
        };
      })
    );

    res.json({ success: true, data: { workspaces: enriched } });
  } catch (error) {
    console.error("Get workspaces error:", error);
    res.status(500).json({ success: false, error: "Failed to get workspaces" });
  }
});

/**
 * PATCH /api/system-admin/workspaces/:workspaceId/tier
 * Change workspace tier (updates both plan + subscriptionTier)
 */
router.patch("/workspaces/:workspaceId/tier", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const { tier } = req.body;

    const validTiers = ["free", "pro", "pro_plus", "enterprise"];
    if (!tier || !validTiers.includes(tier)) {
      return res.status(400).json({ success: false, error: "Invalid tier. Must be: free, pro, pro_plus, or enterprise" });
    }

    const { setWorkspaceTier, forgetEndedSubscription } = await import("../lib/billing/trial-manager");
    await setWorkspaceTier(workspaceId, tier);
    // A hand conversion forgets a subscription that is not live, its status
    // and its id, so a late or replayed Stripe event for it is ignored (D8, D15).
    await forgetEndedSubscription(workspaceId);

    await createAuditLog({
      userId: req.user!.id,
      action: "workspace_tier_changed",
      entityType: "workspace",
      entityId: workspaceId,
      metadata: { newTier: tier },
    });

    res.json({ success: true, tier });
  } catch (error) {
    console.error("Change workspace tier error:", error);
    res.status(500).json({ success: false, error: "Failed to change tier" });
  }
});

/**
 * POST /api/system-admin/workspaces/:workspaceId/reset-usage
 * Reset workspace token usage to 0
 */
router.post("/workspaces/:workspaceId/reset-usage", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.params.workspaceId as string;

    await db
      .update(workspaces)
      .set({ monthlyTokensUsed: 0, monthlyOverageTokens: 0, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));

    await createAuditLog({
      userId: req.user!.id,
      action: "workspace_usage_reset",
      entityType: "workspace",
      entityId: workspaceId,
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Reset workspace usage error:", error);
    res.status(500).json({ success: false, error: "Failed to reset usage" });
  }
});

/**
 * PATCH /api/system-admin/workspaces/:workspaceId/background-cap
 * Sets (integer >= 0) or clears (null) the per-workspace override of the
 * nightly background token cap. F3.
 */
router.patch("/workspaces/:workspaceId/background-cap", async (req: Request, res: Response) => {
  const workspaceId = req.params.workspaceId as string;
  const cap = req.body?.cap;
  if (cap !== null && !(Number.isInteger(cap) && cap >= 0)) {
    return res.status(400).json({ success: false, error: "cap must be an integer >= 0 or null" });
  }
  try {
    const [row] = await db
      .select({ cap: workspaces.nightlyBackgroundCap })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!row) return res.status(404).json({ success: false, error: "Workspace not found" });

    await db
      .update(workspaces)
      .set({ nightlyBackgroundCap: cap, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));

    await createAuditLog({
      userId: req.user!.id,
      action: "workspace_background_cap_set",
      entityType: "workspace",
      entityId: workspaceId,
      workspaceId,
      metadata: { oldCap: row.cap, newCap: cap },
    });

    res.json({ success: true, data: { cap } });
  } catch (error) {
    console.error(`[system-admin] background-cap failed for ${workspaceId}:`, error);
    res.status(500).json({ success: false, error: "Failed to set background cap" });
  }
});

/**
 * POST /api/system-admin/workspaces/:workspaceId/ingest-signals
 * Runs the daily signal ingest for ONE workspace right now (the same
 * ingestSignalsForWorkspace the 01:00 UTC timer calls), so a pipe can be
 * proven the day an integration is reconnected. Honors the fabric flag like
 * the timer does. F2 slice 1, 2026-09-16.
 */
router.post("/workspaces/:workspaceId/ingest-signals", async (req: Request, res: Response) => {
  const workspaceId = req.params.workspaceId as string;
  if (!isSignalFabricEnabled()) {
    return res.status(409).json({ success: false, error: "Signal fabric is disabled (PACE_SIGNAL_FABRIC_ENABLED)" });
  }
  try {
    const counts = await ingestSignalsForWorkspace(workspaceId);
    await createAuditLog({
      userId: req.user!.id,
      action: "workspace_signals_ingested",
      entityType: "workspace",
      entityId: workspaceId,
      workspaceId,
      metadata: counts,
    });
    res.json({ success: true, data: counts });
  } catch (error) {
    console.error(`[system-admin] ingest-signals failed for ${workspaceId}:`, error);
    res.status(500).json({ success: false, error: "Signal ingest failed" });
  }
});

/**
 * POST /api/system-admin/workspaces/:workspaceId/refresh-explore
 * Runs the daily refresh-explore job for ONE workspace right now (the same
 * runRefreshExplore the 06:00 UTC timer calls), so the Composio surface probe
 * can be proven the day it ships. F2 slice 2, 2026-09-16.
 */
router.post("/workspaces/:workspaceId/refresh-explore", async (req: Request, res: Response) => {
  const workspaceId = req.params.workspaceId as string;
  try {
    await runRefreshExplore({ workspaceId });
    await createAuditLog({
      userId: req.user!.id,
      action: "workspace_refresh_explored",
      entityType: "workspace",
      entityId: workspaceId,
      workspaceId,
    });
    res.json({ success: true });
  } catch (error) {
    console.error(`[system-admin] refresh-explore failed for ${workspaceId}:`, error);
    res.status(500).json({ success: false, error: "Refresh-explore failed" });
  }
});

/**
 * GET /api/system-admin/waitlist/export.csv
 * Streams all waitlist signups as a CSV file, paginated server-side to avoid
 * loading the entire table into memory.
 */
router.get("/waitlist/export.csv", async (_req: Request, res: Response) => {
  const today = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "text/csv");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${BRAND_SLUG}-waitlist-${today}.csv"`,
  );

  res.write("email,source,referer,company,team_size,work_lives,created_at\n");

  // Page through to avoid loading everything into memory at once
  const PAGE = 500;
  let offset = 0;
  try {
    while (true) {
      const rows = await db
        .select({
          email: waitlistSignups.email,
          source: waitlistSignups.source,
          referer: waitlistSignups.referer,
          details: waitlistSignups.details,
          createdAt: waitlistSignups.createdAt,
        })
        .from(waitlistSignups)
        .orderBy(desc(waitlistSignups.createdAt))
        .limit(PAGE)
        .offset(offset);
      if (rows.length === 0) break;

      for (const r of rows) {
        const line = [
          csvEscape(r.email),
          csvEscape(r.source ?? ""),
          csvEscape(r.referer ?? ""),
          csvEscape(r.details?.company ?? ""),
          csvEscape(r.details?.teamSize ?? ""),
          csvEscape(r.details?.workLives ?? ""),
          r.createdAt.toISOString(),
        ].join(",");
        res.write(line + "\n");
      }
      if (rows.length < PAGE) break;
      offset += PAGE;
    }
  } catch (err) {
    console.error("[waitlist/export.csv] DB error during stream:", err);
    // Headers already sent — we can't change status. End the response so the client doesn't hang.
  } finally {
    res.end();
  }
});

/**
 * GET /api/system-admin/waitlist
 * Paginated waitlist signups with optional case-insensitive email search.
 *
 * Query params:
 *   limit  (1–200, default 50)
 *   offset (≥0, default 0)
 *   q      (optional search substring — matched against emailLower)
 */
router.get("/waitlist", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const whereClause = q
      ? ilike(waitlistSignups.emailLower, `%${q.toLowerCase()}%`)
      : undefined;

    const [rows, totalRow] = await Promise.all([
      db
        .select()
        .from(waitlistSignups)
        .where(whereClause as any)
        .orderBy(desc(waitlistSignups.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sqlCount() })
        .from(waitlistSignups)
        .where(whereClause as any),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        rows,
        total: Number(totalRow[0]?.count ?? 0),
      },
    });
  } catch (error) {
    console.error("Get waitlist error:", error);
    res.status(500).json({ success: false, error: "Failed to get waitlist" });
  }
});

/**
 * GET /api/system-admin/read-gaps
 * Aggregated backlog of unmet metric reads across all workspaces, sorted by demand + occurrences.
 */
router.get("/read-gaps", async (_req: Request, res: Response) => {
  try {
    const data = await aggregateReadGaps();
    res.json({ success: true, data });
  } catch (err) {
    console.error("[system-admin/read-gaps] error:", err);
    res.status(500).json({ success: false, error: "Failed to load read gaps" });
  }
});

/**
 * GET /api/system-admin/catalog-health
 * Catalog rows carrying a health flag (a refused derive, a slug collision, a slug
 * Composio does not know), the longest standing first. At most 100.
 */
router.get("/catalog-health", async (_req: Request, res: Response) => {
  try {
    const data = await listCatalogHealth();
    res.json({ success: true, data });
  } catch (err) {
    console.error("[system-admin/catalog-health] error:", err);
    res.status(500).json({ success: false, error: "Failed to load catalog health" });
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Spreadsheet formula injection: Excel, Sheets and LibreOffice execute a cell
// that starts with =, +, -, @, tab or CR when the file is opened. The waitlist
// columns are anonymous unauthenticated free text, so neutralise the leading
// character with a single quote before the usual RFC 4180 quoting.
function csvEscape(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export default router;
