import { and, eq, gte, inArray, lt, notInArray, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  initiatives,
  keyResults,
  krCheckins,
  objectives,
  plans,
  teams,
  type MeasurementFrequency,
} from "@shared/schema";
import { dueWithin } from "../dashboard/for-you";
import type { UpcomingItemRow } from "./merge-and-rank";

/**
 * Cadence days per `key_results.measurement_frequency` (a pgEnum). Typed on
 * the enum, so a value added to it without a row here is a compile error.
 */
export const CADENCE_DAYS: Record<MeasurementFrequency, number> = {
  weekly: 7,
  biweekly: 14,
  monthly: 30,
};

/** The column is nullable; NULL reads as its default, weekly. */
export function freqDays(f: MeasurementFrequency | null): number {
  return CADENCE_DAYS[f ?? "weekly"];
}

/**
 * Initiative milestones whose endDate falls within [now, until). Excludes
 * completed/cancelled initiatives. Non-admin viewers see only initiatives
 * in teams they're a member of OR initiatives they own.
 *
 * Window is exclusive on the upper bound (`endDate < until`) to match
 * `for-you.ts:dueWithin` precedent.
 */
export async function selectUpcomingMilestones(
  workspaceId: string,
  userId: string,
  workspaceRole: string,
  visibleTeamIds: string[],
  now: Date,
  until: Date,
): Promise<UpcomingItemRow[]> {
  const isAdmin = workspaceRole === "owner" || workspaceRole === "admin";

  const baseWhere = and(
    eq(initiatives.workspaceId, workspaceId),
    notInArray(initiatives.status, ["completed", "cancelled"]),
    gte(initiatives.endDate, sql`${now.toISOString().slice(0, 10)}::date`),
    lt(initiatives.endDate,  sql`${until.toISOString().slice(0, 10)}::date`),
  );

  const visibilityWhere = isAdmin
    ? baseWhere
    : and(
        baseWhere,
        sql`(${initiatives.teamId} IN (${visibleTeamIds.length > 0
          ? sql.join(visibleTeamIds.map(id => sql`${id}`), sql`,`)
          : sql`NULL`}) OR ${initiatives.ownerId} = ${userId})`,
      );

  const rows = await db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      endDate: initiatives.endDate,
      teamName: teams.name,
    })
    .from(initiatives)
    .leftJoin(teams, eq(teams.id, initiatives.teamId))
    .where(visibilityWhere)
    .orderBy(initiatives.endDate)
    .limit(12);

  return rows.map(r => ({
    id: r.id,
    title: r.title,
    type: "milestone" as const,
    dueAt: new Date(r.endDate as unknown as string),
    teamLabel: r.teamName,
    href: `/initiatives/${r.id}`,
  }));
}

/**
 * KR check-ins coming due in [now, until). Cadence math is delegated to
 * `dueWithin()` from `server/lib/dashboard/for-you.ts` so semantics match
 * ForYouRail's due-soon stream.
 *
 * SQL pre-filters: plan must be in visible set, plan status is non-terminal,
 * KR not achieved, KR has at least one check-in (never-checked-in KRs are
 * `isOverdue` territory, not "upcoming"). Then `dueWithin` filters by window
 * with the per-KR cadence derived via `freqDays`.
 *
 * `ORDER BY last_at ASC LIMIT 200` makes the cap deterministic: the rows
 * most likely to be in-window (oldest check-ins) come first.
 */
export async function selectUpcomingCheckinsDue(
  visiblePlanIds: string[],
  now: Date,
  until: Date,
): Promise<UpcomingItemRow[]> {
  if (visiblePlanIds.length === 0) return [];

  const lastCheckin = db.$with("last_checkin").as(
    db
      .select({
        keyResultId: krCheckins.keyResultId,
        lastAt: sql<Date>`MAX(${krCheckins.createdAt})`.as("last_at"),
      })
      .from(krCheckins)
      .innerJoin(keyResults, eq(keyResults.id, krCheckins.keyResultId))
      .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
      .where(inArray(objectives.planId, visiblePlanIds))
      .groupBy(krCheckins.keyResultId),
  );

  const rows = await db
    .with(lastCheckin)
    .select({
      krId: keyResults.id,
      title: keyResults.title,
      measurement_frequency: keyResults.measurementFrequency,
      last_at: lastCheckin.lastAt,
      plan_id: objectives.planId,
      teamName: teams.name,
    })
    .from(keyResults)
    .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
    .innerJoin(plans, eq(plans.id, objectives.planId))
    .leftJoin(teams, eq(teams.id, plans.teamId))
    .innerJoin(lastCheckin, eq(lastCheckin.keyResultId, keyResults.id))
    .where(
      and(
        inArray(plans.id, visiblePlanIds),
        inArray(plans.status, ["active", "at_risk", "on_track"]),
        sql`${keyResults.status} != 'achieved'`,
        sql`${lastCheckin.lastAt} IS NOT NULL`,
      ),
    )
    .orderBy(lastCheckin.lastAt)
    .limit(200);

  const windowDays = Math.round((until.getTime() - now.getTime()) / 86400_000);
  const out: UpcomingItemRow[] = [];
  for (const r of rows) {
    // `sql<Date>` is a COMPILE-TIME assertion only. A raw SQL alias carries no
    // `mapFromDriverValue`, so MAX(created_at) arrives from the driver as a
    // STRING even though the type says Date — verified against a real DB, where
    // the same column read directly as a Drizzle column does come back as a Date.
    //
    // Passing that string to dueWithin() threw "getTime is not a function", and
    // because index.ts collects these sources with Promise.allSettled, the
    // rejection was swallowed and the ENTIRE check-in category silently vanished
    // from the Upcoming feed — it read as "nothing due" rather than as an error.
    //
    // Every other reader of this same aggregate already wraps it the same way
    // (storage.ts:5417, drift-radar/finding-builder.ts:150). This one didn't.
    const lastAt = r.last_at ? new Date(r.last_at as unknown as string) : null;
    if (!lastAt || Number.isNaN(lastAt.getTime())) continue;
    const cadence = freqDays(r.measurement_frequency);
    const due = dueWithin(lastAt, cadence, windowDays, now);
    if (!due) continue;
    const dueAt = new Date(now.getTime() + due.dueInDays * 86400_000);
    out.push({
      id: r.krId,
      title: r.title,
      type: "check-in",
      dueAt,
      teamLabel: r.teamName,
      href: `/plans/${r.plan_id}?kr=${r.krId}`,
    });
  }
  return out;
}

/**
 * Plans whose `timePeriodEnd` falls within [now, until). Excludes already-
 * closed plans (completed/archived). `draft` plans whose cycle ends this
 * week ARE included - that's an abandoned-draft signal worth surfacing.
 *
 * Scoped via `visiblePlanIds` IN filter. Returns early with [] when the
 * list is empty to avoid a degenerate `IN ()` query.
 */
export async function selectUpcomingPlanReviews(
  visiblePlanIds: string[],
  now: Date,
  until: Date,
): Promise<UpcomingItemRow[]> {
  if (visiblePlanIds.length === 0) return [];

  const rows = await db
    .select({
      id: plans.id,
      name: plans.name,
      timePeriodEnd: plans.timePeriodEnd,
      teamName: teams.name,
    })
    .from(plans)
    .leftJoin(teams, eq(teams.id, plans.teamId))
    .where(
      and(
        inArray(plans.id, visiblePlanIds),
        notInArray(plans.status, ["completed", "archived"]),
        gte(plans.timePeriodEnd, sql`${now.toISOString().slice(0, 10)}::date`),
        lt(plans.timePeriodEnd,  sql`${until.toISOString().slice(0, 10)}::date`),
      ),
    )
    .orderBy(plans.timePeriodEnd)
    .limit(6);

  return rows.map(r => ({
    id: r.id,
    title: r.name,
    type: "review" as const,
    dueAt: new Date(r.timePeriodEnd as unknown as string),
    teamLabel: r.teamName,
    href: `/plans/${r.id}`,
  }));
}
