/**
 * Pull requests by Key Result.
 *
 * Mounted by github-app.ts at /api/workspaces/:workspaceId/github/pull-requests,
 * behind that router's auth, workspace membership and githubIntegration guards.
 * Viewers read and refresh. Editors and above sort.
 */

import { Router, Request, Response } from "express";
import { z } from "zod";
import type {
  PullRequestList,
  PullRequestSuggestResult,
} from "@shared/github-pull-requests";
import { requireEditor } from "../middleware/auth";
import { aiNarrativeLimiter } from "../middleware/rate-limit";
import { requireFeature } from "../lib/billing/tier-guard";
import { isAiConfigured } from "../lib/ai/provider";
import { isGithubAppConfigured } from "../lib/integrations/github-app/client";
import {
  PR_WINDOW_DAYS,
  listPullRequests,
  listSortableKeyResults,
  setPullRequestKeyResults,
  suggestKeyResults,
  syncPullRequests,
} from "../lib/integrations/github-app/pull-requests";
import { createSharedReport, listSharedReports, revokeSharedReport } from "../lib/shared-report";
import { TRIAL_ENDED_MESSAGE } from "../lib/billing/trial-manager";
import { SHARE_MAX_LIVE } from "@shared/shared-report";
import { createAuditLog, getGithubInstallationByWorkspace } from "../storage";

const router = Router({ mergeParams: true });

const limitSchema = z.coerce.number().int().min(1).max(500).default(200);

const assignSchema = z.object({
  assignments: z
    .array(
      z.object({
        pullRequestId: z.string().min(1).max(36),
        keyResultId: z.string().min(1).max(36).nullable(),
      }),
    )
    .min(1)
    .max(200),
});

// ============================================================================
// GET /: the stored list, with the Key Results a pull request can sit under
// ============================================================================
router.get("/", async (req: Request, res: Response) => {
  const limit = limitSchema.safeParse(req.query.limit);
  if (!limit.success) {
    return res.status(400).json({ success: false, error: "limit must be a number from 1 to 500" });
  }
  try {
    const workspaceId = req.workspaceId!;
    const [installation, list, aiConfigured] = await Promise.all([
      getGithubInstallationByWorkspace(workspaceId),
      listPullRequests(workspaceId, limit.data),
      isAiConfigured(workspaceId),
    ]);
    const linked = Array.from(
      new Set(list.pullRequests.map((pr) => pr.keyResultId).filter((id): id is string => id !== null)),
    );
    const data: PullRequestList = {
      connected: !!installation,
      appConfigured: isGithubAppConfigured(),
      aiConfigured,
      canSort: req.workspaceRole !== "viewer",
      windowDays: PR_WINDOW_DAYS,
      pullRequests: list.pullRequests,
      total: list.total,
      keyResults: await listSortableKeyResults(workspaceId, linked),
    };
    res.json({ success: true, data });
  } catch (err) {
    console.error("[github-pull-requests] list failed:", err);
    res.status(500).json({ success: false, error: "Failed to list pull requests" });
  }
});

// ============================================================================
// POST /sync: read GitHub again, at most once a minute for each workspace
// ============================================================================
router.post("/sync", async (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await syncPullRequests(req.workspaceId!) });
  } catch (err) {
    console.error("[github-pull-requests] sync failed:", err);
    res.status(502).json({ success: false, error: "Could not read pull requests from GitHub" });
  }
});

// ============================================================================
// POST /suggest: Pace proposes a Key Result for each unsorted pull request.
// A preview: nothing is stored until PUT /key-results.
// ============================================================================
router.post(
  "/suggest",
  requireEditor,
  requireFeature("aiCommitMapping"),
  aiNarrativeLimiter,
  async (req: Request, res: Response) => {
    const workspaceId = req.workspaceId!;
    try {
      if (!(await isAiConfigured(workspaceId))) {
        return res.status(503).json({
          success: false,
          code: "ai_not_configured",
          error: "No AI key is configured for this workspace",
        });
      }
      const outcome = await suggestKeyResults(workspaceId, req.user!.id);
      if (outcome.status === "locked") {
        return res.status(402).json({ success: false, code: "TRIAL_ENDED", error: TRIAL_ENDED_MESSAGE });
      }
      if (outcome.status === "budget") {
        return res.status(429).json({ success: false, error: "AI token limit reached" });
      }
      const data: PullRequestSuggestResult = { asked: outcome.asked, unread: outcome.unread, suggestions: outcome.suggestions };
      res.json({ success: true, data });
    } catch (err) {
      console.error("[github-pull-requests] suggest failed:", err);
      res.status(503).json({
        success: false,
        code: "ai_unavailable",
        error: "Pace could not sort these pull requests right now",
      });
    }
  },
);

// ============================================================================
// PUT /key-results: place pull requests under Key Results, or under none
// ============================================================================
router.put("/key-results", requireEditor, async (req: Request, res: Response) => {
  const parsed = assignSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "assignments must name 1 to 200 pull requests" });
  }
  try {
    const workspaceId = req.workspaceId!;
    const { assignments } = parsed.data;
    const updated = await setPullRequestKeyResults(workspaceId, assignments);
    // Someone else's id reads the same as an id that does not exist.
    if (updated === null) {
      return res.status(404).json({ success: false, error: "Pull request or Key Result not found" });
    }
    await createAuditLog({
      workspaceId,
      userId: req.user!.id,
      action: "github_pull_requests_sorted",
      entityType: "github_pull_request",
      entityId: assignments.length === 1 ? assignments[0].pullRequestId : undefined,
      metadata: { count: updated },
    });
    res.json({ success: true, data: { updated } });
  } catch (err) {
    console.error("[github-pull-requests] sort failed:", err);
    res.status(500).json({ success: false, error: "Failed to sort pull requests" });
  }
});

// ============================================================================
// Share links: the list above, frozen, and read with no sign in from a link.
// Editors and above make, list and revoke them. The public read is
// routes/shared-reports.ts.
// ============================================================================
router.get("/shares", requireEditor, async (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await listSharedReports(req.workspaceId!) });
  } catch (err) {
    console.error("[github-pull-requests] share list failed:", err);
    res.status(500).json({ success: false, error: "Failed to list share links" });
  }
});

router.post("/shares", requireEditor, async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    // The page is public, so a person with no name is not named by their address.
    const made = await createSharedReport(workspaceId, { id: req.user!.id, name: req.user!.fullName || "A teammate" });
    if (made === "limit") {
      return res.status(409).json({
        success: false,
        code: "share_limit",
        error: `A workspace holds ${SHARE_MAX_LIVE} share links at a time. Revoke one to make another.`,
      });
    }
    await createAuditLog({
      workspaceId,
      userId: req.user!.id,
      action: "report_shared",
      entityType: "shared_report",
      entityId: made.id,
      metadata: { expiresAt: made.expiresAt },
    });
    // `token` is the link's only copy. The request log redacts a field of that name.
    res.status(201).json({ success: true, data: made });
  } catch (err) {
    console.error("[github-pull-requests] share failed:", err);
    res.status(500).json({ success: false, error: "Failed to make a share link" });
  }
});

router.delete("/shares/:shareId", requireEditor, async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const shareId = String(req.params.shareId);
    // Another workspace's link reads the same as one that does not exist.
    if (shareId.length > 36 || !(await revokeSharedReport(workspaceId, shareId))) {
      return res.status(404).json({ success: false, error: "Share link not found" });
    }
    await createAuditLog({
      workspaceId,
      userId: req.user!.id,
      action: "report_share_revoked",
      entityType: "shared_report",
      entityId: shareId,
    });
    res.json({ success: true });
  } catch (err) {
    console.error("[github-pull-requests] share revoke failed:", err);
    res.status(500).json({ success: false, error: "Failed to revoke the share link" });
  }
});

export default router;
