/**
 * Shipping Pulse — 4-state indicator computed from strategy events.
 *
 * Active   → 3+ merged PRs in last 7 days on mapped repos/branches
 * Slowing  → 1-2 merged PRs in last 7 days, OR >50% decline from prior period
 * Stalled  → 0 merged PRs in last 14 days on mapped repos/branches
 * Unmapped → no GitHub data linked to this initiative
 *
 * Source data: pr_merged strategy events with entityType='initiative' and
 * entityId=<initiativeId> (logged by event-handlers.ts when a PR closes merged
 * on a branch that matches an active mapping).
 */

import { db } from "../../../db";
import { strategyEvents, initiativeGithubMappings } from "@shared/schema";
import { and, eq, gte } from "drizzle-orm";

export type ShippingPulseState = "active" | "slowing" | "stalled" | "unmapped";

export interface ShippingPulse {
  state: ShippingPulseState;
  mergedPRsLast7d: number;
  mergedPRsLast14d: number;
  mergedPRsLast28d: number;
  /** % change between (last 7d) and (days 8-14 ago). Negative = declining. */
  deltaPercent: number | null;
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export async function computeShippingPulse(initiativeId: string): Promise<ShippingPulse> {
  // Fast-path: if there are no active mappings, return unmapped without hitting events.
  const mappings = await db
    .select({ id: initiativeGithubMappings.id })
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.initiativeId, initiativeId),
        eq(initiativeGithubMappings.status, "active")
      )
    )
    .limit(1);

  if (mappings.length === 0) {
    return {
      state: "unmapped",
      mergedPRsLast7d: 0,
      mergedPRsLast14d: 0,
      mergedPRsLast28d: 0,
      deltaPercent: null,
    };
  }

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * MS_PER_DAY);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * MS_PER_DAY);
  const twentyEightDaysAgo = new Date(now.getTime() - 28 * MS_PER_DAY);

  const events = await db
    .select({ createdAt: strategyEvents.createdAt })
    .from(strategyEvents)
    .where(
      and(
        eq(strategyEvents.eventType, "pr_merged"),
        eq(strategyEvents.entityType, "initiative"),
        eq(strategyEvents.entityId, initiativeId),
        gte(strategyEvents.createdAt, twentyEightDaysAgo)
      )
    );

  let last7d = 0;
  let last14d = 0;
  let prior7d = 0; // days 8-14 ago
  let last28d = events.length;

  for (const e of events) {
    const t = new Date(e.createdAt).getTime();
    if (t >= sevenDaysAgo.getTime()) {
      last7d++;
      last14d++;
    } else if (t >= fourteenDaysAgo.getTime()) {
      last14d++;
      prior7d++;
    }
  }

  const deltaPercent = prior7d > 0 ? Math.round(((last7d - prior7d) / prior7d) * 100) : null;

  let state: ShippingPulseState;
  if (last14d === 0) {
    state = "stalled";
  } else if (last7d >= 3) {
    state = "active";
  } else if (deltaPercent !== null && deltaPercent <= -50) {
    state = "slowing";
  } else if (last7d >= 1) {
    state = "slowing";
  } else {
    state = "stalled";
  }

  return {
    state,
    mergedPRsLast7d: last7d,
    mergedPRsLast14d: last14d,
    mergedPRsLast28d: last28d,
    deltaPercent,
  };
}
