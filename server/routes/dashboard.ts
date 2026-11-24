/**
 * Dashboard v3 + Pace-presence backend (Task 12).
 *
 * Endpoints:
 *   GET  /api/workspaces/:workspaceId/dashboard/setup-state
 *   GET  /api/workspaces/:workspaceId/dashboard/pace-nudges
 *   GET  /api/workspaces/:workspaceId/dashboard/activity-heatmap
 *   GET  /api/workspaces/:workspaceId/dashboard/strategy-commits
 *
 * The Pace narrative endpoints (cached read, stream token, SSE stream) live in
 * the paid routes/dashboard-narrative.ts and nest into this router.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  requireAuth,
  requireWorkspace,
} from "../middleware/auth";
import { streamTokenLimiter } from "../middleware/rate-limit";
import { getWorkspaceMember } from "../storage";
import { getWorkspaceSetupState } from "../lib/dashboard/setup-state";
import { getPaceNudges } from "../lib/dashboard/pace-nudges";
import { getWorkspaceActivityHeatmap } from "../lib/dashboard/activity-heatmap";
import { getStrategyCommits } from "../lib/dashboard/strategy-commits";
import {
  getWorkspaceCheckinExportRows,
  renderCheckinCsv,
} from "../lib/dashboard/checkins-export";

const router = Router({ mergeParams: true });

// ----------------------------------------------------------------------------
// Shared schemas
// ----------------------------------------------------------------------------


const nudgesQuerySchema = z.object({
  teamId: z.string().max(36).optional(),
  userId: z.string().max(36).optional(),
});

const heatmapQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(60).default(14),
});

const commitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 1) GET /setup-state
// ----------------------------------------------------------------------------

router.get(
  "/:workspaceId/dashboard/setup-state",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const state = await getWorkspaceSetupState(req.workspaceId!);
      return res.json({ success: true, data: state });
    } catch (err) {
      console.error("[dashboard/setup-state] error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load setup state" });
    }
  },
);

// ----------------------------------------------------------------------------
// 2) GET /pace-nudges
// ----------------------------------------------------------------------------

router.get(
  "/:workspaceId/dashboard/pace-nudges",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const parsed = nudgesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid query params" });
    }
    try {
      const result = await getPaceNudges({
        workspaceId: req.workspaceId!,
        teamId: parsed.data.teamId,
        userId: parsed.data.userId,
      });
      return res.json({ success: true, data: result });
    } catch (err) {
      console.error("[dashboard/pace-nudges] error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load nudges" });
    }
  },
);

// ----------------------------------------------------------------------------
// 3) GET /activity-heatmap
// ----------------------------------------------------------------------------

router.get(
  "/:workspaceId/dashboard/activity-heatmap",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const parsed = heatmapQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid query params" });
    }
    try {
      const result = await getWorkspaceActivityHeatmap(
        req.workspaceId!,
        parsed.data.days,
      );
      return res.json({ success: true, data: result });
    } catch (err) {
      console.error("[dashboard/activity-heatmap] error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load heatmap" });
    }
  },
);

// ----------------------------------------------------------------------------
// 4) GET /strategy-commits
// ----------------------------------------------------------------------------

router.get(
  "/:workspaceId/dashboard/strategy-commits",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const parsed = commitsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid query params" });
    }
    try {
      const result = await getStrategyCommits(
        req.workspaceId!,
        parsed.data.limit,
      );
      return res.json({ success: true, data: result });
    } catch (err) {
      console.error("[dashboard/strategy-commits] error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load strategy commits" });
    }
  },
);

// ----------------------------------------------------------------------------
// 4b) GET /kr-checkins.csv — CSV export for the Recent Check-ins card.
// ----------------------------------------------------------------------------

router.get(
  "/:workspaceId/dashboard/kr-checkins.csv",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const rows = await getWorkspaceCheckinExportRows(req.workspaceId!);
      const csv = renderCheckinCsv(rows);
      const datestamp = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="kr-checkins-${req.workspaceId}-${datestamp}.csv"`,
      );
      return res.send(csv);
    } catch (err) {
      console.error("[dashboard/kr-checkins.csv] error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to export check-ins" });
    }
  },
);


export default router;
