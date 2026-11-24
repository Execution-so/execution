import { db } from "../../db";
import {
  userTeamRoles,
  plans,
  objectives,
  keyResults,
  krCheckins,
  krPredictions,
  velocitySnapshots,
  teams,
  initiativeKrLinks,
  initiatives,
  users,
} from "@shared/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { computeKrProgress, daysUntil } from "./quarter-health";
import { listDriftFindings, listStrategyEventsByTeam, getTeamDashboardBreakdown } from "../../storage";

export type KrStatus = "not_started" | "on_track" | "at_risk" | "behind" | "achieved";
export type VelocityTrend = "up" | "down" | "flat";

export interface TeamHeader {
  id: string;
  name: string;
  color: string | null;
  memberCount: number;
  planCount: number;
  daysRemaining: number | null;
  forecastFinalPct: number | null;
}

export interface TeamKr {
  id: string;
  title: string;
  status: KrStatus;
  progressPct: number;
  objectiveTitle: string;
  planName: string;
  /** True when the KR's plan ended before today (timePeriodEnd < today). */
  isPast: boolean;
  /** Display name of the KR owner; falls back to email local-part. */
  ownerName: string;
  /** Raw current value as stored; empty string when null. */
  currentValue: string;
  /** Raw target value as stored; empty string when null. */
  targetValue: string;
  /** Unit suffix (e.g. "%", "$", "count") — empty when null. */
  unit: string;
}

export interface InitiativeCounts {
  active: number;
  blocked: number;
  planned: number;
  completed: number;
}

export interface TeamVelocity {
  current: number;
  deltaPct: number;
  trend: VelocityTrend;
  sparkline: number[];
}

export type YourInitiativeStatus =
  | "not_started"
  | "in_progress"
  | "blocked"
  | "completed";

export interface YourInitiative {
  id: string;
  title: string;
  status: YourInitiativeStatus;
  progressPct: number;
  krLabel: string;
  /** Pre-formatted due-date hint, e.g. "May 24" or "Apr 29 — 11d overdue". */
  dueDate?: string;
}

export interface OwnerStats {
  ownedKrs: number;
  ownedInitiatives: number;
  /** Owned KRs with no check-in in the last 7 days. */
  updatesDue: number;
}

export interface TeamDashboardData {
  team: TeamHeader;
  keyResults: TeamKr[];
  initiativeCounts: InitiativeCounts;
  drift: { items: unknown[]; count: number };
  recentActivity: { items: unknown[]; count: number };
  velocity: TeamVelocity;
  /** Owner-scoped — empty arrays/zeros when no userId or user owns nothing. */
  yourInitiatives: YourInitiative[];
  ownerStats: OwnerStats;
}

const YOUR_INITIATIVES_LIMIT = 10;
const STALE_CHECKIN_DAYS = 7;

function formatDueDate(endDate: string | null, status: string): string | undefined {
  if (!endDate) return undefined;
  if (status === "completed" || status === "cancelled") return undefined;
  // endDate stored as DATE → "YYYY-MM-DD"; parse as UTC noon to avoid TZ flips.
  const end = new Date(`${endDate}T12:00:00Z`);
  if (Number.isNaN(end.getTime())) return undefined;
  const now = new Date();
  const msPerDay = 24 * 60 * 60 * 1000;
  const diffDays = Math.floor((end.getTime() - now.getTime()) / msPerDay);
  const monthDay = end.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return `${monthDay} — ${overdueDays}d overdue`;
  }
  return monthDay;
}

function toYourInitiativeStatus(raw: string | null | undefined): YourInitiativeStatus {
  if (raw === "in_progress" || raw === "blocked" || raw === "completed") return raw;
  return "not_started";
}

/**
 * Week-over-week % change, treating 0 previous as a "flat" baseline.
 */
export function computeVelocityDelta(current: number, previous: number): {
  deltaPct: number;
  trend: VelocityTrend;
} {
  if (previous === 0) {
    return { deltaPct: 0, trend: current > 0 ? "up" : "flat" };
  }
  const deltaPct = Math.round(((current - previous) / previous) * 100);
  if (deltaPct > 2) return { deltaPct, trend: "up" };
  if (deltaPct < -2) return { deltaPct, trend: "down" };
  return { deltaPct, trend: "flat" };
}

const KR_STATUS_VALUES: KrStatus[] = ["not_started", "on_track", "at_risk", "behind", "achieved"];
function toKrStatus(raw: string | null | undefined): KrStatus {
  if (raw && (KR_STATUS_VALUES as string[]).includes(raw)) return raw as KrStatus;
  return "not_started";
}

/**
 * Compute everything the Team Dashboard main column needs in a single call.
 *
 * `userId` enables owner-scoped fields (yourInitiatives + ownerStats). When
 * omitted, those return empty arrays / zeros — server-rendered fallbacks for
 * contexts that don't have an authed user.
 */
export async function computeTeamDashboard(
  workspaceId: string,
  teamId: string,
  userId?: string
): Promise<TeamDashboardData> {
  const [teamRow] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), eq(teams.id, teamId)))
    .limit(1);

  if (!teamRow) {
    throw new Error(`Team ${teamId} not found in workspace ${workspaceId}`);
  }

  const breakdown = await getTeamDashboardBreakdown(workspaceId, teamId);
  const teamBreakdown = breakdown.teams[0];

  const memberCountRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userTeamRoles)
    .where(eq(userTeamRoles.teamId, teamId));
  const memberCount = memberCountRows[0]?.count ?? 0;

  const activePlans = await db
    .select({
      id: plans.id,
      timePeriodEnd: plans.timePeriodEnd,
    })
    .from(plans)
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        eq(plans.teamId, teamId),
        sql`${plans.status} NOT IN ('archived', 'completed')`
      )
    );

  const planCount = activePlans.length;

  let daysRemaining: number | null = null;
  if (activePlans.length > 0) {
    const futureEnds = activePlans
      .map((p) => daysUntil(p.timePeriodEnd as unknown as string))
      .filter((d) => d > 0)
      .sort((a, b) => a - b);
    daysRemaining = futureEnds.length > 0 ? futureEnds[0] : 0;
  }

  const planIds = activePlans.map((p) => p.id);
  let teamKrs: TeamKr[] = [];
  let forecastFinalPct: number | null = null;

  // Fetch objectives and KRs once; reuse for both the KR list and the initiative-counts sections.
  let objRows: { id: string; title: string; planId: string }[] = [];
  type KrRow = typeof keyResults.$inferSelect;
  let krRows: KrRow[] = [];

  if (planIds.length > 0) {
    objRows = await db
      .select({ id: objectives.id, title: objectives.title, planId: objectives.planId })
      .from(objectives)
      .where(inArray(objectives.planId, planIds));

    const planNameById = new Map<string, string>();
    const planEndById = new Map<string, string | null>();
    {
      const planRows = await db
        .select({ id: plans.id, name: plans.name, timePeriodEnd: plans.timePeriodEnd })
        .from(plans)
        .where(inArray(plans.id, planIds));
      for (const p of planRows) {
        planNameById.set(p.id, p.name);
        planEndById.set(p.id, (p.timePeriodEnd as unknown as string) ?? null);
      }
    }
    const todayIso = new Date().toISOString().slice(0, 10);

    const objById = new Map(objRows.map((o) => [o.id, o]));
    const objIds = objRows.map((o) => o.id);

    if (objIds.length > 0) {
      krRows = await db
        .select()
        .from(keyResults)
        .where(inArray(keyResults.objectiveId, objIds));

      // Batch-fetch unique KR owners so we can show their display name on the
      // card. Single round-trip; falls back to "—" if a row's owner isn't in
      // the result set (shouldn't happen, but the FK is enforced and the
      // fallback keeps the card rendering).
      const ownerIds = Array.from(new Set(krRows.map((kr) => kr.ownerId).filter(Boolean)));
      const ownerNameById = new Map<string, string>();
      if (ownerIds.length > 0) {
        const ownerRows = await db
          .select({ id: users.id, fullName: users.fullName, email: users.email })
          .from(users)
          .where(inArray(users.id, ownerIds));
        for (const u of ownerRows) {
          const display = (u.fullName ?? "").trim() || (u.email ?? "").split("@")[0] || "—";
          ownerNameById.set(u.id, display);
        }
      }

      teamKrs = krRows.map((kr) => {
        const baseline = Number(kr.baseline ?? 0);
        const current = Number(kr.currentValue ?? 0);
        const target = Number(kr.target ?? 0);
        const progressPct = Math.round(computeKrProgress(baseline, current, target));
        const obj = objById.get(kr.objectiveId);
        const planEnd = obj ? planEndById.get(obj.planId) ?? null : null;
        const isPast = !!planEnd && planEnd < todayIso;
        return {
          id: kr.id,
          title: kr.title,
          status: toKrStatus(kr.status),
          progressPct,
          objectiveTitle: obj?.title ?? "",
          planName: obj ? planNameById.get(obj.planId) ?? "" : "",
          isPast,
          ownerName: ownerNameById.get(kr.ownerId) ?? "—",
          currentValue: kr.currentValue != null ? String(kr.currentValue) : "",
          targetValue: kr.target != null ? String(kr.target) : "",
          unit: kr.unit ?? "",
        };
      });

      const krIds = krRows.map((k) => k.id);
      if (krIds.length > 0) {
        const preds = await db
          .select({
            keyResultId: krPredictions.keyResultId,
            predictedFinalValue: krPredictions.predictedFinalValue,
          })
          .from(krPredictions)
          .where(inArray(krPredictions.keyResultId, krIds));

        const predByKr = new Map<string, number>();
        for (const p of preds) {
          if (p.predictedFinalValue !== null && p.predictedFinalValue !== undefined) {
            predByKr.set(p.keyResultId, Number(p.predictedFinalValue));
          }
        }

        if (predByKr.size > 0) {
          let sum = 0;
          let n = 0;
          for (const kr of krRows) {
            const raw = predByKr.get(kr.id);
            if (typeof raw !== "number") continue;
            const baseline = Number(kr.baseline ?? 0);
            const target = Number(kr.target ?? 0);
            sum += computeKrProgress(baseline, raw, target);
            n += 1;
          }
          forecastFinalPct = n > 0 ? Math.round(sum / n) : null;
        }
      }
    }
  }

  let active = 0;
  let planned = 0;
  const blocked = teamBreakdown?.blockedInitiatives ?? 0;
  const completed = teamBreakdown?.completedInitiatives ?? 0;

  // Re-use objRows and krRows already fetched above — avoids duplicate DB round-trips.
  {
    const krIds = krRows.map((k) => k.id);
    if (krIds.length > 0) {
      const initRows = await db
        .select({ id: initiatives.id, status: initiatives.status })
        .from(initiatives)
        .innerJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
        .where(inArray(initiativeKrLinks.keyResultId, krIds));

      const seen = new Set<string>();
      for (const row of initRows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        if (row.status === "in_progress") active += 1;
        else if (row.status === "not_started") planned += 1;
      }
    }
  }

  const initiativeCounts: InitiativeCounts = { active, blocked, planned, completed };

  const driftAll = await listDriftFindings(workspaceId, { teamId });
  const drift = { items: driftAll.slice(0, 3), count: driftAll.length };

  const activityItems = await listStrategyEventsByTeam(workspaceId, teamId, 8);
  const recentActivity = { items: activityItems, count: activityItems.length };

  let sparkline: number[] = [];
  if (planIds.length > 0) {
    const snaps = await db
      .select({
        weekStartDate: velocitySnapshots.weekStartDate,
        velocityPoints: velocitySnapshots.velocityPoints,
      })
      .from(velocitySnapshots)
      .where(
        and(
          eq(velocitySnapshots.workspaceId, workspaceId),
          inArray(velocitySnapshots.planId, planIds)
        )
      )
      .orderBy(desc(velocitySnapshots.weekStartDate))
      .limit(8 * Math.max(1, planIds.length));

    const byWeek = new Map<string, number>();
    for (const s of snaps) {
      const key = String(s.weekStartDate);
      byWeek.set(key, (byWeek.get(key) ?? 0) + Number(s.velocityPoints ?? 0));
    }
    sparkline = Array.from(byWeek.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .slice(-8)
      .map(([, v]) => Math.round(v));
  }

  const current = sparkline.length > 0 ? sparkline[sparkline.length - 1] : 0;
  const previous = sparkline.length >= 2 ? sparkline[sparkline.length - 2] : 0;
  const { deltaPct, trend } = computeVelocityDelta(current, previous);

  // Owner-scoped: initiatives owned by the user in this team (with KR title),
  // plus aggregate ownerStats. All scoped via the existing teamId — initiatives
  // carry a teamId directly, KRs are scoped through their plan→team.
  let yourInitiatives: YourInitiative[] = [];
  let ownerStats: OwnerStats = { ownedKrs: 0, ownedInitiatives: 0, updatesDue: 0 };
  if (userId) {
    const ownedInitRows = await db
      .select({
        id: initiatives.id,
        title: initiatives.title,
        status: initiatives.status,
        endDate: initiatives.endDate,
        progressPercentage: initiatives.progressPercentage,
        updatedAt: initiatives.updatedAt,
        krId: initiativeKrLinks.keyResultId,
        krTitle: keyResults.title,
      })
      .from(initiatives)
      .leftJoin(initiativeKrLinks, eq(initiativeKrLinks.initiativeId, initiatives.id))
      .leftJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
      .where(
        and(
          eq(initiatives.workspaceId, workspaceId),
          eq(initiatives.teamId, teamId),
          eq(initiatives.ownerId, userId),
          sql`${initiatives.status} <> 'cancelled'`
        )
      )
      .orderBy(desc(initiatives.updatedAt))
      .limit(YOUR_INITIATIVES_LIMIT);

    yourInitiatives = ownedInitRows.map((row) => ({
      id: row.id,
      title: row.title,
      status: toYourInitiativeStatus(row.status as string),
      progressPct: Math.round(Number(row.progressPercentage ?? 0)),
      krLabel: row.krTitle ?? "Unlinked",
      dueDate: formatDueDate(row.endDate as unknown as string | null, row.status as string),
    }));

    // ownedInitiatives = total (not just the display-limited 10), excluding cancelled.
    const ownedInitCountRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(initiatives)
      .where(
        and(
          eq(initiatives.workspaceId, workspaceId),
          eq(initiatives.teamId, teamId),
          eq(initiatives.ownerId, userId),
          sql`${initiatives.status} <> 'cancelled'`
        )
      );
    const ownedInitiativesCount = ownedInitCountRows[0]?.count ?? 0;

    // ownedKrs + updatesDue: scope KRs through the team's active plans. krRows
    // (above) already lists those KRs — filter by ownerId locally instead of
    // a fresh DB call.
    const ownedKrRows = krRows.filter((kr) => kr.ownerId === userId);
    const ownedKrsCount = ownedKrRows.length;

    let updatesDue = 0;
    if (ownedKrRows.length > 0) {
      const sevenDaysAgo = new Date(Date.now() - STALE_CHECKIN_DAYS * 24 * 60 * 60 * 1000);
      const recentCheckins = await db
        .select({ keyResultId: krCheckins.keyResultId })
        .from(krCheckins)
        .where(
          and(
            inArray(
              krCheckins.keyResultId,
              ownedKrRows.map((kr) => kr.id)
            ),
            sql`${krCheckins.createdAt} >= ${sevenDaysAgo}`
          )
        );
      const krsWithRecent = new Set(recentCheckins.map((r) => r.keyResultId));
      updatesDue = ownedKrRows.filter((kr) => !krsWithRecent.has(kr.id)).length;
    }

    ownerStats = {
      ownedKrs: ownedKrsCount,
      ownedInitiatives: ownedInitiativesCount,
      updatesDue,
    };
  }

  return {
    team: {
      id: teamRow.id,
      name: teamRow.name,
      color: teamRow.color ?? null,
      memberCount,
      planCount,
      daysRemaining,
      forecastFinalPct,
    },
    keyResults: teamKrs,
    initiativeCounts,
    drift,
    recentActivity,
    velocity: {
      current: Math.round(current),
      deltaPct,
      trend,
      sparkline,
    },
    yourInitiatives,
    ownerStats,
  };
}
