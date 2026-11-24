// getPaceNudges — reads top "open" drift findings and shapes them for the
// dashboard PaceNudgesRail (Task 27). Open = status not in {resolved, accepted}
// and not currently snoozed (i.e. status='snoozed' AND snoozedUntil > now is
// filtered out, but expired snoozes count as open).
//
// Mirrors the inclusion logic of server/storage.ts → listDriftFindings so the
// rail and the /drift-radar page never disagree on what's active.
//
// db path: uses the bypass form "../../../server/db" (rather than "../db") on
// purpose — server/lib/dashboard/__mocks__/db-stub.ts is aliased to "../db"
// by vitest.config.ts for pure-fn tests of sibling files; this helper needs
// the real db at test time. See vitest.config.ts comment for the full story.
import { db } from "../../../server/db";
import {
  driftFindings,
  initiativeKrLinks,
  keyResults,
  objectives,
  plans,
} from "../../../shared/schema";
import { and, desc, eq, inArray, or, isNull, sql } from "drizzle-orm";

export interface PaceNudge {
  id: string;
  text: string;
  /** Visual band — high → red, medium → amber, low → violet. */
  severity: "red" | "amber" | "violet";
  /** Always 'driftFinding' in v1. Reserved for future polymorphic nudge sources. */
  entityType: "driftFinding" | "initiative" | "kr";
  /** ID of the drift finding (or its underlying entity, when we add sources). */
  entityId: string;
  /** Plan team this finding rolls up to, via initiative→KR→objective→plan.teamId. */
  teamId: string | null;
  /** Human-relative timestamp — '3m ago', '2h ago', '1d ago'. */
  when: string;
  /** Original computedAt timestamp, for clients that want absolute time. */
  createdAt: Date;
}

interface GetPaceNudgesArgs {
  workspaceId: string;
  /** Optional team scope. Filters to findings whose initiative→KR rolls up to a plan on this team. */
  teamId?: string;
  /** Reserved for future per-user personalisation. Unused in v1. */
  userId?: string;
  /** Max nudges returned. Default 5 (rail surface budget). */
  limit?: number;
}

const SEVERITY_TO_BAND: Record<"high" | "medium" | "low", "red" | "amber" | "violet"> = {
  high: "red",
  medium: "amber",
  low: "violet",
};

/**
 * Keep the first occurrence of each initiative — mirrors `listDriftFindings`,
 * which already dedupes this way. Without this the rail can surface multiple
 * findings on the same initiative across different signal types or periods,
 * crowding out other initiatives. Findings with no initiativeId (workspace-
 * level signals) are kept individually.
 */
function dedupeByInitiative<T extends { initiativeId: string | null }>(
  rows: T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    if (!r.initiativeId) {
      out.push(r);
      continue;
    }
    if (seen.has(r.initiativeId)) continue;
    seen.add(r.initiativeId);
    out.push(r);
  }
  return out;
}

export async function getPaceNudges(
  args: GetPaceNudgesArgs
): Promise<{ nudges: PaceNudge[] }> {
  const limit = args.limit ?? 5;
  // Fetch headroom so dedupe-by-initiative can actually reach `limit` distinct
  // initiatives. Three is enough in practice — the rail rarely surfaces the
  // same initiative 4+ times across different signal types in a single
  // computed batch.
  const fetchLimit = limit * 3;
  const now = new Date();

  // "Open" = status NOT IN ('resolved', 'accepted') AND not actively snoozed.
  // Keep the row if any of:
  //   (a) status isn't 'snoozed' at all (i.e. 'new' or 'acknowledged'), OR
  //   (b) snoozedUntil IS NULL (defensive — schema column is nullable), OR
  //   (c) snoozedUntil is in the past (expired snooze counts as open again).
  const openCondition = and(
    sql`${driftFindings.status} NOT IN ('resolved', 'accepted')`,
    or(
      sql`${driftFindings.status} <> 'snoozed'`,
      isNull(driftFindings.snoozedUntil),
      sql`${driftFindings.snoozedUntil} <= ${now}`
    )
  );

  type Row = {
    id: string;
    initiativeId: string | null;
    severity: "low" | "medium" | "high";
    driftScore: string;
    claim: string;
    computedAt: Date;
    teamId: string | null;
  };

  let rows: Row[];
  if (args.teamId) {
    // Join chain: drift_findings → key_results → objectives → plans (.teamId).
    // An initiative-anchored finding reaches its Key Results through
    // initiative_kr_links, a KR-anchored one (initiativeId null, keyResultId
    // set, whatever its signal type) through its own keyResultId: the same
    // join as listDriftFindings in server/storage.ts.
    // selectDistinct because a single initiative can link to multiple KRs.
    const joined = await db
      .selectDistinct({
        id: driftFindings.id,
        initiativeId: driftFindings.initiativeId,
        severity: driftFindings.severity,
        driftScore: driftFindings.driftScore,
        claim: driftFindings.claim,
        computedAt: driftFindings.computedAt,
        teamId: plans.teamId,
        status: driftFindings.status,
        snoozedUntil: driftFindings.snoozedUntil,
      })
      .from(driftFindings)
      .leftJoin(
        initiativeKrLinks,
        eq(initiativeKrLinks.initiativeId, driftFindings.initiativeId)
      )
      .innerJoin(
        keyResults,
        or(
          eq(keyResults.id, initiativeKrLinks.keyResultId),
          and(isNull(driftFindings.initiativeId), eq(keyResults.id, driftFindings.keyResultId))
        )
      )
      .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
      .innerJoin(plans, eq(plans.id, objectives.planId))
      .where(
        and(
          eq(driftFindings.workspaceId, args.workspaceId),
          eq(plans.workspaceId, args.workspaceId),
          eq(plans.teamId, args.teamId),
          openCondition
        )
      )
      // Sort: severity DESC (high > medium > low, by Postgres enum order)
      // then recency DESC. We drop driftScore as a tiebreaker here — the rail
      // wants "highest severity, then most recent" so users see fresh signals,
      // not stale-but-slightly-higher-scored ones.
      .orderBy(desc(driftFindings.severity), desc(driftFindings.computedAt))
      .limit(fetchLimit);
    rows = joined.map((r) => ({
      id: r.id,
      initiativeId: r.initiativeId,
      severity: r.severity,
      driftScore: r.driftScore,
      claim: r.claim,
      computedAt: r.computedAt,
      teamId: r.teamId,
    }));
  } else {
    // No team filter: skip the join entirely, but still resolve teamId per row
    // (via a second pass) so the rail can render team chips when relevant.
    const baseRows = await db
      .select({
        id: driftFindings.id,
        initiativeId: driftFindings.initiativeId,
        severity: driftFindings.severity,
        driftScore: driftFindings.driftScore,
        claim: driftFindings.claim,
        computedAt: driftFindings.computedAt,
      })
      .from(driftFindings)
      .where(and(eq(driftFindings.workspaceId, args.workspaceId), openCondition))
      // Sort: severity DESC (high > medium > low, by Postgres enum order)
      // then recency DESC. We drop driftScore as a tiebreaker here — the rail
      // wants "highest severity, then most recent" so users see fresh signals,
      // not stale-but-slightly-higher-scored ones.
      .orderBy(desc(driftFindings.severity), desc(driftFindings.computedAt))
      .limit(fetchLimit);

    // Resolve teamId per row (one query, IN-list). Findings with null
    // initiativeId have null teamId by definition.
    const initiativeIds = baseRows
      .map((r) => r.initiativeId)
      .filter((x): x is string => x != null);
    const teamByInitiative = new Map<string, string | null>();
    if (initiativeIds.length > 0) {
      const teamLookup = await db
        .selectDistinct({
          initiativeId: initiativeKrLinks.initiativeId,
          teamId: plans.teamId,
        })
        .from(initiativeKrLinks)
        .innerJoin(keyResults, eq(keyResults.id, initiativeKrLinks.keyResultId))
        .innerJoin(objectives, eq(objectives.id, keyResults.objectiveId))
        .innerJoin(plans, eq(plans.id, objectives.planId))
        .where(inArray(initiativeKrLinks.initiativeId, initiativeIds));
      for (const t of teamLookup) {
        // First non-null wins. Multiple KR links could point to different
        // teams in theory; we just pick one for display purposes.
        if (!teamByInitiative.has(t.initiativeId)) {
          teamByInitiative.set(t.initiativeId, t.teamId);
        }
      }
    }
    rows = baseRows.map((r) => ({
      id: r.id,
      initiativeId: r.initiativeId,
      severity: r.severity,
      driftScore: r.driftScore,
      claim: r.claim,
      computedAt: r.computedAt,
      teamId: r.initiativeId ? teamByInitiative.get(r.initiativeId) ?? null : null,
    }));
  }

  const deduped = dedupeByInitiative(rows).slice(0, limit);
  const nudges: PaceNudge[] = deduped.map((r) => ({
    id: r.id,
    text: r.claim,
    severity: SEVERITY_TO_BAND[r.severity],
    entityType: "driftFinding",
    entityId: r.id,
    teamId: r.teamId,
    when: formatRelative(r.computedAt, now),
    createdAt: r.computedAt,
  }));

  return { nudges };
}

/**
 * '3m ago' / '2h ago' / '4d ago'. Anything under a minute is shown as '1m ago'
 * (the rail doesn't need second-level precision — sub-minute reads as noisy).
 */
export function formatRelative(d: Date, now: Date = new Date()): string {
  const ms = now.getTime() - d.getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
