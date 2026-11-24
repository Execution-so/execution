/**
 * Reverse trial lifecycle management.
 * New workspaces start on Pro for 14 days, then downgrade to Free if not converted.
 */

import { db } from "../../db";
import { workspaces } from "@shared/schema";
import { eq, lt, and, ne, isNull, or } from "drizzle-orm";
import { type SubscriptionTier, TRIAL_CONFIG, getTierConfig, isSelfHosted } from "./tier-config";

/**
 * Set workspace tier — always updates BOTH `subscriptionTier` (feature gating)
 * and `plan` (display/billing) to keep them in sync.
 *
 * All tier changes MUST go through this function. Never update
 * `subscriptionTier` or `plan` individually. The tier's Pace budget and
 * overage cap come with it (a caller may override them, as a trial does).
 */
export async function setWorkspaceTier(
  workspaceId: string,
  tier: SubscriptionTier,
  extraFields?: Record<string, unknown>,
): Promise<void> {
  const { monthlyTokenBudget, overageCapMultiplier } = getTierConfig(tier);
  await db
    .update(workspaces)
    .set({
      subscriptionTier: tier,
      plan: tier,
      monthlyTokenBudget,
      overageCapMultiplier,
      updatedAt: new Date(),
      // Deliberately placing a workspace on a paid tier resolves the trial.
      // Without this, `downgradeAllExpiredTrials` (which selects on
      // trialConverted=false AND tier!=free) claws every upgrade back to free
      // on the next daily run — and zeroes the usage counters each time.
      // Spread *before* extraFields so an explicit caller override wins:
      // `initializeTrial` passes trialConverted:false to start a real trial.
      ...(tier !== "free" ? { trialConverted: true } : {}),
      ...extraFields,
    })
    .where(eq(workspaces.id, workspaceId));
}

export interface TrialStatus {
  isTrialing: boolean;
  trialEndsAt: Date | null;
  daysRemaining: number;
  trialConverted: boolean;
  currentTier: string;
}

/**
 * Initialize a reverse trial for a newly created workspace.
 * Sets tier=pro (Cloud Team) with Team's budget and overage cap; the trial ends in 14 days.
 */
export async function initializeTrial(workspaceId: string): Promise<void> {
  // Self-host has no trial. Free keeps the raw tier checks in step with its features.
  if (isSelfHosted()) {
    await setWorkspaceTier(workspaceId, "free");
    return;
  }

  // Idempotency guard: don't re-initialize if already trialing or converted
  const [existing] = await db
    .select({ trialEndsAt: workspaces.trialEndsAt, trialConverted: workspaces.trialConverted })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (existing?.trialEndsAt || existing?.trialConverted) {
    return; // Already initialized
  }

  const now = new Date();
  const trialEnd = new Date(now);
  trialEnd.setDate(trialEnd.getDate() + TRIAL_CONFIG.durationDays);

  const resetAt = new Date(now);
  resetAt.setDate(resetAt.getDate() + 30);

  await setWorkspaceTier(workspaceId, TRIAL_CONFIG.tier, {
    monthlyTokenBudget: TRIAL_CONFIG.tokenBudget,
    overageCapMultiplier: TRIAL_CONFIG.overageCapMultiplier,
    trialEndsAt: trialEnd,
    trialConverted: false,
    tokenBudgetResetAt: resetAt,
    monthlyTokensUsed: 0,
    monthlyOverageTokens: 0,
  });
}

/**
 * Check the trial status for a workspace.
 */
export async function checkTrialExpiry(workspaceId: string): Promise<TrialStatus> {
  const [workspace] = await db
    .select({
      subscriptionTier: workspaces.subscriptionTier,
      trialEndsAt: workspaces.trialEndsAt,
      trialConverted: workspaces.trialConverted,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!workspace) {
    return {
      isTrialing: false,
      trialEndsAt: null,
      daysRemaining: 0,
      trialConverted: false,
      currentTier: "free",
    };
  }

  const now = new Date();
  const trialEnd = workspace.trialEndsAt ? new Date(workspace.trialEndsAt) : null;
  const isTrialing = !!(
    trialEnd &&
    trialEnd > now &&
    !workspace.trialConverted
  );

  const daysRemaining = trialEnd
    ? Math.max(0, Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
    : 0;

  return {
    isTrialing,
    trialEndsAt: trialEnd,
    daysRemaining,
    trialConverted: workspace.trialConverted || false,
    currentTier: workspace.subscriptionTier || "free",
  };
}

/**
 * Downgrade a workspace whose trial has expired.
 * Sets tier=free, adjusts budget to free tier defaults.
 */
export async function downgradeExpiredTrial(workspaceId: string): Promise<void> {
  const freeConfig = getTierConfig("free");

  await setWorkspaceTier(workspaceId, "free", {
    monthlyTokenBudget: freeConfig.monthlyTokenBudget,
    overageCapMultiplier: freeConfig.overageCapMultiplier,
    monthlyTokensUsed: 0,
    monthlyOverageTokens: 0,
  });
}

/**
 * Find and downgrade all workspaces with expired trials.
 * Called by the daily scheduled job.
 */
export async function downgradeAllExpiredTrials(): Promise<number> {
  const now = new Date();

  const expiredWorkspaces = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(
      and(
        lt(workspaces.trialEndsAt, now),
        eq(workspaces.trialConverted, false),
        ne(workspaces.subscriptionTier, "free")
      )
    );

  for (const ws of expiredWorkspaces) {
    await downgradeExpiredTrial(ws.id);
  }

  return expiredWorkspaces.length;
}
