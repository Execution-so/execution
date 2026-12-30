/**
 * Reverse trial lifecycle management.
 * A new Cloud workspace starts a 14 day Team trial. When it ends unpaid the
 * workspace keeps its tier and everything it made but is locked (read-only,
 * no AI, no outbound) until an owner picks a plan (decision 0016, spec
 * docs/superpowers/specs/2026-12-04-trial-end-lock-design.md).
 */

import { db } from "../../db";
import { workspaces, workspaceMembers } from "@shared/schema";
import { and, eq, isNotNull, notInArray } from "drizzle-orm";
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
  await db
    .update(workspaces)
    .set({
      ...tierFields(tier),
      updatedAt: new Date(),
      // Spread after tierFields so an explicit caller override wins:
      // `initializeTrial` passes trialConverted:false to start a real trial.
      ...extraFields,
    })
    .where(eq(workspaces.id, workspaceId));
}

/**
 * The columns setWorkspaceTier writes, for a caller that must write them in its
 * own conditional UPDATE (applySubscription), so the tier never lands apart from
 * the state that justified it.
 */
export function tierFields(tier: SubscriptionTier) {
  const { monthlyTokenBudget, overageCapMultiplier } = getTierConfig(tier);
  return {
    subscriptionTier: tier,
    plan: tier,
    monthlyTokenBudget,
    overageCapMultiplier,
    // Deliberately placing a workspace on a paid tier resolves the trial,
    // which is what unlocks a locked workspace (isWorkspaceLocked).
    ...(tier !== "free" ? { trialConverted: true } : {}),
  };
}

/** The workspace columns the lock reads. The status is required so tsc finds every select that feeds the lock. */
export interface TrialFields {
  subscriptionTier: string | null;
  trialEndsAt: Date | string | null;
  trialConverted: boolean | null;
  stripeSubscriptionStatus: string | null;
}

/** Subscription statuses that lock a paid workspace (D4: retry, then lock). */
export const DEAD_SUBSCRIPTION_STATUSES = ["canceled", "unpaid", "paused"] as const;

/** Subscription statuses Stripe still bills. */
export const LIVE_SUBSCRIPTION_STATUSES = ["active", "trialing", "past_due"];
export const isLiveStatus = (status: string | null | undefined) => status != null && LIVE_SUBSCRIPTION_STATUSES.includes(status);

/**
 * The one rule for a locked workspace (decision 0016). Cloud has no Free, so a
 * Cloud workspace on `free` (set by hand, or a trial that never started) is
 * locked, and so is one whose trial ended unpaid. Self-hosted never locks.
 */
export function isWorkspaceLocked(ws: TrialFields, now: Date = new Date()): boolean {
  if (isSelfHosted()) return false;
  // Explicit values only: the columns default to free/false, so a partial row
  // (a test stub, a narrow select) never reads as locked by omission.
  if (ws.subscriptionTier === "free") return true;
  if (ws.stripeSubscriptionStatus != null && (DEAD_SUBSCRIPTION_STATUSES as readonly string[]).includes(ws.stripeSubscriptionStatus)) return true;
  return !ws.trialConverted && ws.trialEndsAt != null && new Date(ws.trialEndsAt) <= now;
}

/**
 * isWorkspaceLocked as a SQL condition on a workspaces alias, for raw queries
 * that must leave locked workspaces out before a LIMIT. Keep the two in step;
 * the backfill test in pace/memory/maintenance.test.ts runs it on a real row.
 */
export function lockedWorkspaceSql(alias: string): string {
  if (isSelfHosted()) return "false";
  const dead = DEAD_SUBSCRIPTION_STATUSES.map((st) => `'${st}'`).join(", ");
  // COALESCE: a NULL status or trial end must read as not locked, never as NULL (NOT NULL drops the row too).
  return `COALESCE(${alias}.subscription_tier = 'free' OR ${alias}.stripe_subscription_status IN (${dead}) OR (${alias}.trial_ends_at <= now() AND ${alias}.trial_converted IS NOT TRUE), false)`;
}

/** The line every refusal shows, for an ended trial and an ended plan alike (D21); the client toasts it as is. */
export const TRIAL_ENDED_MESSAGE =
  "This workspace is read-only. An owner or admin can choose Team or Business in Billing. Unpaid workspaces may be deleted at least 90 days after the trial or plan ends.";

export interface TrialStatus {
  isTrialing: boolean;
  /** Read-only until it pays (isWorkspaceLocked). */
  locked: boolean;
  trialEndsAt: Date | null;
  daysRemaining: number;
  trialConverted: boolean;
  currentTier: string;
  /** The Stripe subscription's last status, null without one. */
  subscriptionStatus: string | null;
  /** When a portal cancel takes effect (D26), null when not cancelling. */
  cancelAt: Date | null;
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
      stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
      stripeCancelAt: workspaces.stripeCancelAt,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!workspace) {
    return {
      isTrialing: false,
      locked: false,
      trialEndsAt: null,
      daysRemaining: 0,
      trialConverted: false,
      currentTier: "free",
      subscriptionStatus: null,
      cancelAt: null,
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
    locked: isWorkspaceLocked(workspace, now),
    trialEndsAt: trialEnd,
    daysRemaining,
    trialConverted: workspace.trialConverted || false,
    currentTier: workspace.subscriptionTier || "free",
    subscriptionStatus: workspace.stripeSubscriptionStatus,
    cancelAt: workspace.stripeCancelAt,
  };
}

/**
 * Sign up starts the trial with one backoff retry (D10). A trial that still
 * fails to start leaves the workspace on `free`, which locks it until
 * `recoverMissedTrial` catches it on the owner's first request; log a tag the
 * Railway log search can find so failures stay visible.
 */
export async function startTrial(
  workspaceId: string,
  opts?: { retryDelayMs?: number },
): Promise<void> {
  const retryDelayMs = opts?.retryDelayMs ?? 250;
  try {
    await initializeTrial(workspaceId);
  } catch {
    if (retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    try {
      await initializeTrial(workspaceId);
    } catch (err) {
      console.error(`[trial-init-failed] workspace=${workspaceId}`, err);
    }
  }
}

/**
 * Lazy recovery for a Cloud workspace whose trial failed to start on creation.
 * Only runs when the workspace is still on `free` with no trial or subscription
 * history, and the requesting owner has never had a trial on any owned workspace
 * (one trial per owner, D13). Returns true when the trial was started so the
 * caller can treat the workspace as unlocked for this request.
 */
export async function recoverMissedTrial(
  workspaceId: string,
  userId: string,
  ws: TrialFields,
): Promise<boolean> {
  if (isSelfHosted()) return false;
  if (
    ws.subscriptionTier !== "free" ||
    ws.trialEndsAt != null ||
    ws.trialConverted === true ||
    ws.stripeSubscriptionStatus != null
  ) {
    return false;
  }

  try {
    const owned = await db
      .select({
        role: workspaceMembers.role,
        trialEndsAt: workspaces.trialEndsAt,
        trialConverted: workspaces.trialConverted,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId));

    if (!startsWithTrial(owned)) return false;

    await initializeTrial(workspaceId);
    return true;
  } catch (err) {
    console.error(`[trial-init-recovery-failed] workspace=${workspaceId}`, err);
    return false;
  }
}

/**
 * One trial per owner (decision 0016): a new workspace starts a trial only when
 * its creator owns none that had one, else it waits for a plan. Self-hosted
 * always "starts" one, since initializeTrial is what sets its tier.
 */
export function startsWithTrial(owned: Array<{ role: string; trialEndsAt: Date | string | null; trialConverted: boolean | null }>): boolean {
  if (isSelfHosted()) return true;
  return !owned.some((w) => w.role === "owner" && (w.trialEndsAt != null || w.trialConverted === true));
}

/** The lock for a workspace by id, for routes that check membership themselves (D7). */
export async function isWorkspaceIdLocked(workspaceId: string): Promise<boolean> {
  const [ws] = await db
    .select({
      subscriptionTier: workspaces.subscriptionTier,
      trialEndsAt: workspaces.trialEndsAt,
      trialConverted: workspaces.trialConverted,
      stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return !!ws && isWorkspaceLocked(ws);
}

/**
 * System Admin's hand conversion (D8, D15): drop a stored subscription that is
 * not live, so the lock lifts and a later event for it changes nothing (D16:
 * with nothing stored only a new subscription is taken, and that id is gone).
 * A live one is kept: Stripe still bills it.
 */
export async function forgetEndedSubscription(workspaceId: string): Promise<boolean> {
  const cleared = await db
    .update(workspaces)
    .set({ stripeSubscriptionId: null, stripeSubscriptionStatus: null, stripeCancelAt: null })
    .where(and(eq(workspaces.id, workspaceId), isNotNull(workspaces.stripeSubscriptionStatus), notInArray(workspaces.stripeSubscriptionStatus, LIVE_SUBSCRIPTION_STATUSES)))
    .returning({ id: workspaces.id });
  return cleared.length > 0;
}
