/**
 * Token budget enforcement and consumption tracker.
 * Wraps existing trackAIUsage() and additionally manages workspace-level budget counters.
 */

import { db } from "../../db";
import { workspaces, workspaceMembers, notifications } from "@shared/schema";
import { and, eq, inArray, isNull, lt, not, or, sql } from "drizzle-orm";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { trackAIUsage, getWorkspaceAIUsage } from "../../storage";
import { getTierConfig, isSelfHosted, BUDGET_THRESHOLDS, type SubscriptionTier } from "./tier-config";
import { parseStoredModelPolicy } from "../ai/policy";
import type { ModelRole } from "../ai/provider";
import { isWorkspaceLocked } from "./trial-manager";

export interface BudgetCheckResult {
  allowed: boolean;
  budget: number;
  used: number;
  overage: number;
  overageCap: number;
  remaining: number;
  usagePercent: number;
  tier: string;
  isTrialing: boolean;
  trialEndsAt: Date | null;
  /** T6 (eng-review 6A): "your key, your bill" must be literally true. A
   *  workspace running on its own provider key is METERED but never DENIED -
   *  consumeTokens keeps recording in both modes, only enforcement differs. */
  meterMode: "enforce" | "observe";
  /** The trial ended unpaid (decision 0016): no AI at all, whatever the meter mode. */
  locked: boolean;
}

/**
 * Check whether a workspace can consume more tokens.
 * Reads from the hot-path workspace columns for fast enforcement.
 */
export async function checkTokenBudget(workspaceId: string): Promise<BudgetCheckResult> {
  const [workspace] = await db
    .select({
      subscriptionTier: workspaces.subscriptionTier,
      monthlyTokenBudget: workspaces.monthlyTokenBudget,
      monthlyTokensUsed: workspaces.monthlyTokensUsed,
      monthlyOverageTokens: workspaces.monthlyOverageTokens,
      overageCapMultiplier: workspaces.overageCapMultiplier,
      trialEndsAt: workspaces.trialEndsAt,
      trialConverted: workspaces.trialConverted,
      stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
      modelPolicy: workspaces.modelPolicy,
      modelApiKeyEncrypted: workspaces.modelApiKeyEncrypted,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!workspace) {
    return {
      allowed: false,
      budget: 0,
      used: 0,
      overage: 0,
      overageCap: 0,
      remaining: 0,
      usagePercent: 100,
      tier: "free",
      isTrialing: false,
      trialEndsAt: null,
      meterMode: "enforce",
      locked: false,
    };
  }

  const tier = (workspace.subscriptionTier || "free") as SubscriptionTier;
  const budget = workspace.monthlyTokenBudget || getTierConfig(tier).monthlyTokenBudget;
  const used = workspace.monthlyTokensUsed || 0;
  const overage = workspace.monthlyOverageTokens || 0;
  // `??`: a stored 0 (Free's "no overage") is a real cap, not a missing one.
  const multiplier = workspace.overageCapMultiplier ?? getTierConfig(tier).overageCapMultiplier;
  const overageCap = Math.floor(budget * multiplier);
  const totalLimit = budget + overageCap;
  const totalUsed = used + overage;
  const remaining = Math.max(0, totalLimit - totalUsed);
  const usagePercent = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 100;

  // Read-lenient parse: an unreadable stored policy just means enforce here.
  // The provider factory is the fail-closed layer for that case, not the meter.
  const deploymentMode = parseStoredModelPolicy(workspace.modelPolicy).policy?.deploymentMode ?? "saas";
  const meterMode: "enforce" | "observe" =
    isSelfHosted() || deploymentMode !== "saas" || workspace.modelApiKeyEncrypted != null ? "observe" : "enforce";

  const isTrialing = !!(
    workspace.trialEndsAt &&
    new Date(workspace.trialEndsAt) > new Date() &&
    !workspace.trialConverted
  );

  const locked = isWorkspaceLocked(workspace);

  return {
    // observe => record, never deny; a locked workspace is denied in both.
    allowed: !locked && (meterMode === "observe" || totalUsed < totalLimit),
    budget,
    used,
    overage,
    overageCap,
    remaining,
    usagePercent,
    tier,
    isTrialing,
    trialEndsAt: workspace.trialEndsAt ? new Date(workspace.trialEndsAt) : null,
    meterMode,
    locked,
  };
}

/** `monthly_token_budget`'s column default. Sign up and every tier change write a real budget over it. */
const UNSET_TOKEN_BUDGET = 5000;

/**
 * The daily budget job. A workspace past its reset date starts a new month.
 * One with no reset date gets its first month now. If its budget is still the
 * column default, nothing ever granted it one (sign up swallows a failed
 * initializeTrial, leaving the column defaults: tier free since migration
 * 0017, pro_plus before it, with no trial and no payment), so it gets Free's budget, never its tier's. A budget set any other
 * way, by hand included, is kept. Every UPDATE checks its own condition on the
 * row, so a tier change or a second server running this at once is safe.
 */
export async function runMonthlyTokenReset(
  now = new Date(),
  executor: Pick<typeof db, "update"> = db,
): Promise<{ reset: number; freeBudget: number; keptBudget: number }> {
  const nextReset = new Date(now);
  nextReset.setDate(nextReset.getDate() + 30);
  const newMonth = { monthlyTokensUsed: 0, monthlyOverageTokens: 0, tokenBudgetResetAt: nextReset, updatedAt: now };
  const free = getTierConfig("free");
  const returnId = { id: workspaces.id };

  const reset = await executor
    .update(workspaces)
    .set(newMonth)
    .where(lt(workspaces.tokenBudgetResetAt, now))
    .returning(returnId);
  const unsetBudget = or(isNull(workspaces.monthlyTokenBudget), eq(workspaces.monthlyTokenBudget, UNSET_TOKEN_BUDGET));
  const neverGranted = await executor
    .update(workspaces)
    .set({ ...newMonth, monthlyTokenBudget: free.monthlyTokenBudget, overageCapMultiplier: free.overageCapMultiplier })
    .where(and(isNull(workspaces.tokenBudgetResetAt), unsetBudget))
    .returning(returnId);
  // The exact opposite condition, so a row signed up between the two UPDATEs waits for the next run's Free branch.
  const granted = await executor
    .update(workspaces)
    .set(newMonth)
    .where(and(isNull(workspaces.tokenBudgetResetAt), not(unsetBudget!)))
    .returning(returnId);
  return { reset: reset.length, freeBudget: neverGranted.length, keptBudget: granted.length };
}

/**
 * Moves one request's tokens past the budget from the monthly counter to
 * overage. Relative, never an absolute write: a reset that commits after the
 * increment leaves the row under budget, so nothing moves into the new month,
 * and two requests at once each move only their own share, read off the row.
 */
export async function shiftOverflowToOverage(
  workspaceId: string,
  overflow: number,
  executor: Pick<typeof db, "update"> = db,
): Promise<void> {
  const shift = sql`GREATEST(LEAST(${overflow}, ${workspaces.monthlyTokensUsed} - ${workspaces.monthlyTokenBudget}), 0)`;
  await executor
    .update(workspaces)
    .set({
      monthlyTokensUsed: sql`${workspaces.monthlyTokensUsed} - ${shift}`,
      monthlyOverageTokens: sql`${workspaces.monthlyOverageTokens} + ${shift}`,
      updatedAt: new Date(),
    })
    .where(eq(workspaces.id, workspaceId));
}

/**
 * Consume tokens after an AI request. Wraps existing trackAIUsage() and
 * atomically updates workspace-level counters. Fires warning/exhausted
 * notifications at threshold crossings.
 */
export async function consumeTokens(data: {
  workspaceId: string;
  userId: string;
  model: ModelRole;
  modelId?: string;
  requestType: string;
  promptTokens: number;
  completionTokens: number;
  iterations?: number;
  toolCalls?: unknown;
  totalDurationMs?: number;
  parentMessageId?: string;
}): Promise<{ weightedTokens: number; budgetCheck: BudgetCheckResult }> {
  // 1. Track in existing aiRequestLogs + workspaceAiUsage tables
  await trackAIUsage(data);

  // 2. Compute weighted tokens
  const totalTokens = data.promptTokens + data.completionTokens;
  const multiplier = data.model === "engine" ? 5 : 1;
  const weightedTokens = totalTokens * multiplier;

  // 3. Atomically increment counters and return updated values in a single query
  //    This eliminates the TOCTOU race condition by using SQL-level atomic increment.
  const [updated] = await db
    .update(workspaces)
    .set({
      monthlyTokensUsed: sql`${workspaces.monthlyTokensUsed} + ${weightedTokens}`,
      updatedAt: new Date(),
    })
    .where(eq(workspaces.id, data.workspaceId))
    .returning({
      monthlyTokensUsed: workspaces.monthlyTokensUsed,
      monthlyTokenBudget: workspaces.monthlyTokenBudget,
      subscriptionTier: workspaces.subscriptionTier,
    });

  // 4. Check if we've crossed the budget boundary and need to shift overage
  const budget = updated?.monthlyTokenBudget || 0;
  const totalUsedNow = updated?.monthlyTokensUsed || 0;
  if (totalUsedNow > budget && budget > 0) {
    await shiftOverflowToOverage(data.workspaceId, Math.min(weightedTokens, totalUsedNow - budget));
  }

  // 5. Check for threshold crossings and fire notifications
  const afterCheck = await checkTokenBudget(data.workspaceId);
  const newPercent = afterCheck.usagePercent;
  const previousPercent = budget > 0
    ? Math.min(100, Math.round(((totalUsedNow - weightedTokens) / budget) * 100))
    : 100;

  // T6 6A: own-key workspaces are metered, not billed by us. Telling them to
  // "upgrade your plan" over a budget they are not spending is nonsense.
  if (afterCheck.meterMode === "enforce") {
    if (previousPercent < BUDGET_THRESHOLDS.warningPercent && newPercent >= BUDGET_THRESHOLDS.warningPercent) {
      await fireTokenNotification(data.workspaceId, data.userId, "token_budget_warning", newPercent);
    }

    if (previousPercent < BUDGET_THRESHOLDS.exhaustedPercent && newPercent >= BUDGET_THRESHOLDS.exhaustedPercent) {
      await fireTokenNotification(data.workspaceId, data.userId, "token_budget_exhausted", newPercent);
    }
  }

  return { weightedTokens, budgetCheck: afterCheck };
}

export type SubAgentUsageParams = {
  workspaceId: string;
  userId: string;
  model: ModelRole;
  modelId?: string;
  requestType: string;
  promptTokens: number;
  completionTokens: number;
  iterations?: number;
  toolCalls?: unknown;
  totalDurationMs?: number;
  parentMessageId: string; // REQUIRED for sub-agent dispatches
};

/**
 * Track token usage for a sub-agent (verifier, summarizer, etc.).
 * Unlike consumeTokens(), parentMessageId is required here — every sub-agent
 * dispatch must be linked back to the parent assistant message for rollup.
 * Routes through consumeTokens() so budget enforcement runs identically.
 */
export async function trackSubAgentUsage(params: SubAgentUsageParams): Promise<void> {
  if (!params.parentMessageId) {
    throw new Error("trackSubAgentUsage: parentMessageId is required for sub-agent dispatches");
  }
  await consumeTokens({
    workspaceId: params.workspaceId,
    userId: params.userId,
    model: params.model,
    modelId: params.modelId,
    requestType: params.requestType,
    promptTokens: params.promptTokens,
    completionTokens: params.completionTokens,
    iterations: params.iterations,
    toolCalls: params.toolCalls,
    totalDurationMs: params.totalDurationMs,
    parentMessageId: params.parentMessageId,
  });
}

/**
 * Who hears that the budget crossed a line. A call with no person behind it
 * (an API key, the Slack bot, a nightly job) is charged to the Pace system
 * user, who reads no notifications, so the warning used to reach nobody. Those
 * go to the workspace's owners and admins, the people who can act on a budget.
 */
async function budgetNoticeRecipients(workspaceId: string, userId: string): Promise<string[]> {
  if (userId !== PACE_SYSTEM_USER_ID) return [userId];
  const rows = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(workspaceMembers.role, ["owner", "admin"])));
  return rows.map((row) => row.userId);
}

async function fireTokenNotification(
  workspaceId: string,
  userId: string,
  type: "token_budget_warning" | "token_budget_exhausted",
  usagePercent: number
) {
  try {
    const recipients = await budgetNoticeRecipients(workspaceId, userId);
    if (recipients.length === 0) return;

    const title =
      type === "token_budget_warning"
        ? `AI token budget at ${usagePercent}%`
        : "AI token budget exhausted";

    const message =
      type === "token_budget_warning"
        ? `Your workspace has used ${usagePercent}% of its monthly AI token budget. Consider upgrading your plan for more tokens.`
        : "Your workspace has exhausted its monthly AI token budget. Pace is now in limited mode. Upgrade your plan or wait for the next billing cycle.";

    await db.insert(notifications).values(
      recipients.map((recipient) => ({
        workspaceId,
        userId: recipient,
        type,
        title,
        message,
        relatedEntityType: "workspace",
        relatedEntityId: workspaceId,
      })),
    );
  } catch (err) {
    console.error(`Failed to create ${type} notification:`, err);
  }
}
