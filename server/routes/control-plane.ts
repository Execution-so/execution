import { Router, Request, Response } from "express";
import { z } from "zod";
import { krValueSchema } from "@shared/kr-value";
import { requireApiKey } from "../middleware/api-key-auth";
import { controlPlaneRateLimiter } from "../lib/control-plane/rate-limiter";
import { getStrategicPriorities } from "../lib/control-plane/priorities";
import { checkAlignment } from "../lib/control-plane/alignment-check";
import { reportProgress } from "../lib/control-plane/progress-reporter";
import { queryContext } from "../lib/control-plane/context-query";
import { checkTokenBudget } from "../lib/billing/token-tracker";
import { isAiConfigured } from "../lib/ai/provider";
import { logControlPlaneAccess } from "../lib/control-plane/access-log";

const router = Router();

// All routes require API key auth + rate limiting
router.use(requireApiKey, controlPlaneRateLimiter);

// ============================================================================
// GET /priorities — Strategic priorities ranked by urgency
// ============================================================================
router.get("/priorities", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const teamId = req.query.teamId as string | undefined;

    logControlPlaneAccess(req, "priorities", { teamId });

    const result = await getStrategicPriorities(workspaceId, { teamId });
    res.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[ControlPlane] priorities error:", error);
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

// ============================================================================
// GET /alignment-check — Check initiative alignment with strategy
// ============================================================================
router.get("/alignment-check", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const description = req.query.description as string;
    const teamId = req.query.teamId as string | undefined;

    if (!description) {
      return res.status(400).json({ success: false, error: "description query parameter is required" });
    }

    logControlPlaneAccess(req, "alignment_check", { teamId });

    const budget = await checkTokenBudget(workspaceId);
    if (!budget.allowed) {
      return res.status(429).json({ success: false, error: "AI token limit reached" });
    }

    // The check is a model call. Say why it cannot run instead of a bare 500.
    if (!(await isAiConfigured(workspaceId))) {
      return res.status(503).json({ success: false, error: "No AI key is configured for this workspace" });
    }

    const result = await checkAlignment(workspaceId, description, teamId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[ControlPlane] alignment-check error:", error);
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

// ============================================================================
// POST /report-progress — Report progress on an initiative
// ============================================================================
const reportProgressSchema = z.object({
  initiativeId: z.string().min(1),
  progressUpdate: z.string().optional(),
  metrics: z.array(z.object({
    keyResultId: z.string().min(1),
    currentValue: krValueSchema,
    note: z.string().optional(),
  })).optional(),
});

router.post("/report-progress", async (req: Request, res: Response) => {
  // An agent member's progress is a proposal a person approves (decision 0015), never a direct write.
  if (req.agentUserId) {
    return res.status(403).json({ success: false, error: "An agent member reports progress as a proposal, through /mcp" });
  }
  try {
    const workspaceId = req.workspaceId!;
    const body = reportProgressSchema.parse(req.body);

    logControlPlaneAccess(req, "report_progress", {
      initiativeId: body.initiativeId,
    });

    const result = await reportProgress(workspaceId, body);
    if (!result) {
      return res.status(404).json({ success: false, error: "Initiative not found" });
    }
    res.json({ success: true, data: result });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: "Validation error", details: error.errors });
    }
    console.error("[ControlPlane] report-progress error:", error);
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

// ============================================================================
// GET /context — Strategic context and document insights
// ============================================================================
router.get("/context", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const query = req.query.query as string | undefined;

    logControlPlaneAccess(req, "context", { query });

    const result = await queryContext(workspaceId, query);
    res.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[ControlPlane] context error:", error);
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

export default router;
