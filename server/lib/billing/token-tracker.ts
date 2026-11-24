/**
 * Token budget enforcement and consumption tracker.
 * Wraps existing trackAIUsage() and additionally manages workspace-level budget counters.
 */

import { db } from "../../db";
import { workspaces, workspaceMembers, notifications } from "@shared/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { trackAIUsage, getWorkspaceAIUsage } from "../../storage";
import { getTierConfig, isSelfHosted, BUDGET_THRESHOLDS, type SubscriptionTier } from "./tier-config";
import { parseStoredModelPolicy } from "../ai/policy";
import type { ModelRole } from "../ai/provider";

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
    };
  }

  const tier = (workspace.subscriptionTier || "free") as SubscriptionTier;
  const budget = workspace.monthlyTokenBudget || getTierConfig(tier).monthlyTokenBudget;
  const used = workspace.monthlyTokensUsed || 0;
  const overage = workspace.monthlyOverageTokens || 0;
  const multiplier = workspace.overageCapMultiplier || getTierConfig(tier).overageCapMultiplier;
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

  return {
    // observe => record, never deny.
    allowed: meterMode === "observe" || totalUsed < totalLimit,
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
  };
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
    const overageAmount = totalUsedNow - budget;
    await db
      .update(workspaces)
      .set({
        monthlyTokensUsed: budget,
        monthlyOverageTokens: sql`${workspaces.monthlyOverageTokens} + ${overageAmount}`,
        updatedAt: new Date(),
      })
      .where(eq(workspaces.id, data.workspaceId));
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
