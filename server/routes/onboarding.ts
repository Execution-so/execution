import { findPulseConversation, getPulseMessages } from "../storage";
import { getPriorOnboardingState } from "../lib/pace/onboarding-state";
import type { OnboardingDraftSummary } from "@shared/onboarding";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireWorkspace, requireEditor, requireOwner } from "../middleware/auth";
import { getDraftOnboardingPlanForWorkspace, getPlan, getWorkspace, createAuditLog, deleteOnboardingDraftPlan, getPulseConversation } from "../storage";
import { isSelfHosted } from "../lib/billing/tier-config";
import { isAiConfigured } from "../lib/ai/provider";
import { commitOnboardingDraft } from "../lib/onboarding/commit-draft";
import { createSampleData } from "../lib/onboarding/sample-data";
import { createQuickStartPlan } from "../lib/onboarding/quick-start";
import { krValueSchema } from "@shared/kr-value";
import { QUICK_START_MAX_KEY_RESULTS } from "@shared/onboarding";
import { isConnectReadingEnabled } from "../lib/onboarding/connect-reading-flag";
import { isSignalEngineEnabled } from "../lib/onboarding/signal-engine-flag";
import { isComposioConfigured } from "../edition-apps";
import { startReadingRun, getReadingStatus, reconstructStatusFromSignals } from "../lib/onboarding/reading-sampler";
import { startSignalRun, getSignalStatus } from "../lib/onboarding/signal-engine";
import { setReadGapDemand, upsertReadGap } from "../lib/onboarding/gap-store";
import { RESOLVER_VERSION } from "../lib/onboarding/metric-resolver";

const router = Router();

/**
 * GET /api/onboarding/draft
 *
 * Returns the user's current draft plan (status='draft' + an onboarding plan name)
 * with its full objective/KR/initiative tree, or { draft: null }. Used by the
 * onboarding orchestrator on mount to rehydrate the success screen across sessions.
 */
router.get("/draft", requireAuth, requireWorkspace, async (req, res) => {
  try {
    const draft = await getDraftOnboardingPlanForWorkspace(req.workspaceId!);
    // Only the signed-in creator's interview. Never expose raw message metadata.
    if (req.query?.resume === "1") {
      const conversation = await findPulseConversation(req.workspaceId!, req.user!.id, "onboarding");
      if (conversation) {
        const rows = (await getPulseMessages(conversation.id, { limit: 500 })).reverse();
        const last = rows.findLast(row => row.role === "assistant" && row.metadata && "onboardingState" in Object(row.metadata));
        const review = rows.map(row => (row.metadata as { review?: OnboardingDraftSummary } | null)?.review)
          .findLast(r => r && r.planId === draft?.planId);
        if (draft && review) {
          draft.insight = review.insight;
          draft.changes = review.changes;
          const quotes = new Map(review.objectives.flatMap(o => o.keyResults.map(k => [k.id, k.targetQuote] as const)));
          for (const obj of draft.objectives) for (const kr of obj.keyResults) kr.targetQuote = quotes.get(kr.id);
        }
        return res.json({ success: true, data: { draft, resume: {
          conversationId: conversation.id,
          extractedState: getPriorOnboardingState(rows),
          complete: Boolean((last?.metadata as { isComplete?: boolean })?.isComplete),
          messages: rows.filter(m => m.role === "user" || m.role === "assistant")
            .map(({ id, role, content, createdAt }) => ({ id, role, content, timestamp: createdAt })),
        } } });
      }
    }
    res.json({ success: true, data: { draft } });
  } catch (err) {
    console.error("[onboarding/draft GET] error:", err);
    res.status(500).json({ success: false, error: "Failed to load draft" });
  }
});

/**
 * GET /api/onboarding/config
 *
 * Onboarding-scoped feature-flag discovery for the orchestrator (Part 3). The
 * client fetches this once on mount; connectReadingEnabled=false OR a fetch
 * error makes the orchestrator fall back to the Part-2 auto-skip placeholders
 * (fail-closed). composioConnectEnabled drives whether Composio roster cards
 * render Connect or the neutral "Coming soon" pill. NOT a global /api/config —
 * flags stay server-side; this endpoint is additive + onboarding-scoped.
 */
router.get("/config", requireAuth, requireWorkspace, async (req, res) => {
  res.json({
    success: true,
    data: {
      connectReadingEnabled: isConnectReadingEnabled(),
      composioConnectEnabled: Boolean(process.env.PACE_COMPOSIO_CONNECT_ENABLED) && isComposioConfigured(),
      signalEngineEnabled: isSignalEngineEnabled(),
      sampleDataAvailable: isSelfHosted(),
      // The interview needs a model. The screen says so up front instead of
      // letting the first answer run into a 503.
      aiConfigured: await isAiConfigured(req.workspaceId),
    },
  });
});

/**
 * POST /api/onboarding/sample-data
 *
 * Self-hosted installs only (404 on Cloud). Fills a workspace that has not
 * finished onboarding with one live sample plan and ends onboarding. It is the
 * way in for an admin with no AI key, and for one who wants to look around
 * before writing a real plan. Owner only, like every creator write.
 */
router.post("/sample-data", requireAuth, requireWorkspace, requireOwner, async (req, res) => {
  if (!isSelfHosted()) return res.status(404).json({ success: false, error: "Not found" });
  const workspaceId = req.workspaceId!;
  try {
    // ponytail: two requests at the same instant can both pass this check and
    // write two sample plans. The button disables itself; take a row lock on
    // the workspace here if that ever shows up.
    const workspace = await getWorkspace(workspaceId);
    if (!workspace) return res.status(404).json({ success: false, error: "Not found" });
    if (workspace.onboardingCompleted) {
      return res.status(409).json({ success: false, error: "This workspace is already set up" });
    }

    const { planId } = await createSampleData({
      workspaceId,
      userId: req.user!.id,
      workspaceRole: req.workspaceRole!,
    });
    await createAuditLog({
      userId: req.user!.id,
      workspaceId,
      action: "onboarding_sample_data_created",
      entityType: "plan",
      entityId: planId,
      metadata: { source: "self-host-sample-data" },
    });
    res.json({ success: true, data: { planId } });
  } catch (err) {
    console.error("[onboarding/sample-data POST] error:", err);
    res.status(500).json({ success: false, error: "Could not create the sample data" });
  }
});

const quickStartBodySchema = z.object({
  keyResults: z
    .array(
      z
        .object({
          title: z.string().trim().min(2).max(200),
          from: krValueSchema.optional(),
          to: krValueSchema.optional(),
          unit: z.string().trim().max(50).optional(),
        })
        // A starting number with nowhere to go cannot be tracked.
        .refine((kr) => kr.from === undefined || kr.to !== undefined, {
          message: "Add where this number should end, or leave both numbers empty",
          path: ["to"],
        }),
    )
    .min(1)
    .max(QUICK_START_MAX_KEY_RESULTS),
});

/**
 * POST /api/onboarding/quick-start
 *
 * The way in with no interview, in every edition: up to three Key Results
 * become one live plan that shows no objectives layer, and onboarding ends.
 * Owner only, like every creator write.
 */
router.post("/quick-start", requireAuth, requireWorkspace, requireOwner, async (req, res) => {
  const parsed = quickStartBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Validation failed", details: parsed.error.flatten() });
  }
  const workspaceId = req.workspaceId!;
  try {
    // ponytail: the same race as sample data above, two requests at the same
    // instant can both pass this check. The form disables itself while saving.
    const workspace = await getWorkspace(workspaceId);
    if (!workspace) return res.status(404).json({ success: false, error: "Not found" });
    if (workspace.onboardingCompleted) {
      return res.status(409).json({ success: false, error: "This workspace is already set up" });
    }

    const { planId } = await createQuickStartPlan({
      workspaceId,
      userId: req.user!.id,
      workspaceRole: req.workspaceRole!,
      keyResults: parsed.data.keyResults,
    });
    await createAuditLog({
      userId: req.user!.id,
      workspaceId,
      action: "onboarding_quick_start_created",
      entityType: "plan",
      entityId: planId,
      metadata: { keyResults: parsed.data.keyResults.length },
    });
    res.json({ success: true, data: { planId } });
  } catch (err) {
    console.error("[onboarding/quick-start POST] error:", err);
    res.status(500).json({ success: false, error: "Could not save your Key Results" });
  }
});

const commitBodySchema = z.object({
  workspaceId: z.string().min(1),
  planId: z.string().min(1),
});

/**
 * POST /api/onboarding/draft/commit
 *
 * Transactionally:
 *   - plans.status: 'draft' → 'active'
 *   - workspaces.onboarding_completed: false → true
 *   - pulse_conversations.phase: 'onboarding' → 'chat' (matching workspace)
 *
 * Returns 409 if the plan is not currently 'draft' (defends against
 * double-commit and the discard-during-commit race).
 */
router.post(
  "/draft/commit",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req, res) => {
    const parsed = commitBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: "Invalid request body" });
    }
    const { workspaceId, planId } = parsed.data;

    // A body naming another workspace answers as a missing plan does.
    if (workspaceId !== req.workspaceId) {
      return res.status(404).json({ success: false, error: "Plan not found" });
    }

    try {
      const plan = await getPlan(planId);
      if (!plan || plan.workspaceId !== workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }
      if (plan.status !== "draft") {
        return res
          .status(409)
          .json({ success: false, error: "Plan is not in draft state", currentStatus: plan.status });
      }

      await commitOnboardingDraft(workspaceId, planId);

      // Audit log AFTER the transaction commits, so a rollback never produces
      // an audit row for an action that didn't actually happen.
      await createAuditLog({
        userId: req.user!.id,
        workspaceId,
        action: "onboarding_draft_committed",
        entityType: "plan",
        entityId: planId,
        metadata: { source: "onboarding-phase-2" },
      });

      res.json({ success: true, planId });
    } catch (err) {
      console.error("[onboarding/draft/commit POST] error:", err);
      res.status(500).json({ success: false, error: "Commit failed" });
    }
  },
);

const discardBodySchema = z.object({
  workspaceId: z.string().min(1),
  planId: z.string().min(1),
});

/**
 * POST /api/onboarding/draft/discard
 *
 * Hard-deletes the draft plan via deleteOnboardingDraftPlan() — first removes
 * workspace-scoped initiatives linked to the plan's KRs (which plain
 * deletePlan() would orphan), then cascades through FKs to
 * objectives/keyResults/initiativeKrLinks in one transaction. Conversation stays in
 * phase='onboarding' so the user can refine immediately. Workspace
 * onboardingCompleted stays false.
 *
 * Pre-checks plan.status === 'draft'; rejects 409 otherwise (paranoia: never
 * let /discard cascade-delete an active plan).
 */
router.post(
  "/draft/discard",
  requireAuth,
  requireWorkspace,
  requireEditor,
  async (req, res) => {
    const parsed = discardBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: "Invalid request body" });
    }
    const { workspaceId, planId } = parsed.data;

    // A body naming another workspace answers as a missing plan does.
    if (workspaceId !== req.workspaceId) {
      return res.status(404).json({ success: false, error: "Plan not found" });
    }

    try {
      const plan = await getPlan(planId);
      if (!plan || plan.workspaceId !== workspaceId) {
        return res.status(404).json({ success: false, error: "Plan not found" });
      }
      if (plan.status !== "draft") {
        return res
          .status(409)
          .json({ success: false, error: "Plan is not in draft state", currentStatus: plan.status });
      }

      await deleteOnboardingDraftPlan(planId);
      await createAuditLog({
        userId: req.user!.id,
        workspaceId,
        action: "onboarding_draft_discarded",
        entityType: "plan",
        entityId: planId,
        metadata: { source: "onboarding-phase-2" },
      });

      res.json({ success: true });
    } catch (err) {
      console.error("[onboarding/draft/discard POST] error:", err);
      res.status(500).json({ success: false, error: "Discard failed" });
    }
  },
);

/**
 * POST /api/onboarding/reading/start — idempotent kick of the bounded read-sampling
 * run for the workspace's connected tools. 404 when the flag is off (dark posture).
 * Cooldown (existing run < 10 min) is the rate limit. requireEditor: the workspace
 * creator who just ran connects is at least owner.
 */
router.post("/reading/start", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  if (!isConnectReadingEnabled()) return res.status(404).json({ success: false, error: "Not found" });
  try {
    const status = await startReadingRun(req.workspaceId!);
    res.json({ success: true, data: status });
  } catch (err) {
    console.error("[onboarding/reading/start] error:", err);
    res.status(500).json({ success: false, error: "Failed to start reading" });
  }
});

/**
 * GET /api/onboarding/reading/status — poll the in-memory run; reconstruct a done
 * view from today's onboarding_ signal rows if no in-memory run exists (restart /
 * different instance). Reads memory only on the hot path — no provider calls.
 */
router.get("/reading/status", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  if (!isConnectReadingEnabled()) return res.status(404).json({ success: false, error: "Not found" });
  try {
    const inMemory = getReadingStatus(req.workspaceId!);
    const status = inMemory ?? (await reconstructStatusFromSignals(req.workspaceId!));
    res.json({ success: true, data: status });
  } catch (err) {
    console.error("[onboarding/reading/status] error:", err);
    res.status(500).json({ success: false, error: "Failed to read status" });
  }
});

/**
 * POST /api/onboarding/signals/start — kick off the cold-start signal engine for
 * the given conversation. Idempotent (matching run within lease returns early).
 * Ownership-verified: conversationId must belong to req.workspaceId + req.user.id.
 * 404 when the flag is off (dark posture). requireEditor: the workspace creator
 * who reaches Step 3 is at least owner.
 */
router.post("/signals/start", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  if (!isSignalEngineEnabled()) return res.status(404).json({ success: false, error: "Not found" });
  try {
    const conversationId = (req.body ?? {}).conversationId;
    if (!conversationId || typeof conversationId !== "string") {
      return res.status(400).json({ success: false, error: "conversationId required" });
    }
    const conv = await getPulseConversation(conversationId);
    if (!conv || conv.workspaceId !== req.workspaceId || conv.userId !== req.user!.id) {
      return res.status(404).json({ success: false, error: "Not found" });
    }
    const status = await startSignalRun({ conversationId, userId: req.user!.id, workspaceId: req.workspaceId! });
    res.json({ success: true, data: status });
  } catch (err) {
    console.error("[onboarding/signals/start] error:", err);
    res.status(500).json({ success: false, error: "Failed to start signal run" });
  }
});

/**
 * GET /api/onboarding/signals/status — poll the signal engine run for the given
 * conversationId. Returns { data: SignalStatusWire } when the run exists (in-memory
 * or persisted), or { data: null } while the run has not yet been recorded
 * (client keeps polling). Ownership-verified. 404 when the flag is off.
 */
router.get("/signals/status", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  if (!isSignalEngineEnabled()) return res.status(404).json({ success: false, error: "Not found" });
  try {
    const conversationId = req.query.conversationId;
    if (!conversationId || typeof conversationId !== "string") {
      return res.status(400).json({ success: false, error: "conversationId required" });
    }
    const conv = await getPulseConversation(conversationId);
    if (!conv || conv.workspaceId !== req.workspaceId || conv.userId !== req.user!.id) {
      return res.status(404).json({ success: false, error: "Not found" });
    }
    const status = await getSignalStatus(conversationId); // ASYNC — must await
    res.json({ success: true, data: status ?? null });
  } catch (err) {
    console.error("[onboarding/signals/status] error:", err);
    res.status(500).json({ success: false, error: "Failed to read signal status" });
  }
});

const flagReadBodySchema = z.object({
  conversationId: z.string().min(1),
  tool: z.string().min(1),
  metricKey: z.string().min(1),
});

/**
 * POST /api/onboarding/read-gaps
 *
 * Records a "this number looks wrong" flag from the user. SECURITY-LOAD-BEARING:
 * the endpoint does NOT trust client-supplied metric facts. It re-derives
 * (tool, metricKey, value, unit, label) from the SERVER'S OWN persisted signal
 * run (getSignalStatus → agenticReads), so the recorded gap reflects what was
 * actually pulled. The client body carries only { conversationId, tool, metricKey }
 * — used as lookup keys only, never as data written.
 */
router.post("/read-gaps", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  try {
    const parsed = flagReadBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: "Invalid request" });
    }
    const { conversationId, tool, metricKey } = parsed.data;

    // Ownership check — same shape as GET /signals/status.
    const conv = await getPulseConversation(conversationId);
    if (!conv || conv.workspaceId !== req.workspaceId || conv.userId !== req.user!.id) {
      return res.status(404).json({ success: false, error: "Not found" });
    }

    // Re-derive the metric facts from the server's OWN run — never trust the client.
    const status = await getSignalStatus(conversationId);
    const match = status?.agenticReads?.find((r) => r.tool === tool && r.metricKey === metricKey);
    if (!match) {
      return res.status(400).json({ success: false, error: "Read not found in this run" });
    }

    await upsertReadGap({
      workspaceId: req.workspaceId!,
      conversationId,
      dataType: "metric",
      tool: match.tool,
      targetKey: match.metricKey,
      targetPhrase: match.label,
      reason: "wrong_value",
      demand: true,
      resolverVersion: RESOLVER_VERSION,
      contextJson: { flaggedValue: match.value, unit: match.unit, source: "user_flag" },
    });
    res.json({ success: true });
  } catch (err) {
    console.error("[onboarding/read-gaps POST] error:", err);
    res.status(500).json({ success: false, error: "Failed to record feedback" });
  }
});

router.patch("/read-gaps/:id/demand", requireAuth, requireWorkspace, requireEditor, async (req, res) => {
  try {
    await setReadGapDemand(req.params.id as string, req.workspaceId!);
    res.json({ success: true });
  } catch (err) {
    console.error("[onboarding/read-gaps/demand] error:", err);
    res.status(500).json({ success: false, error: "Failed to set demand" });
  }
});

export default router;
