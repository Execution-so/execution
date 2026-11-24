// ============================================================================
// Strategy Commits (Dashboard v3 "Strategy Commit Log" card)
// ============================================================================
// Derives a feed of high-signal strategy events from TWO sources:
//
//   - `audit_logs` — read for entity_type='plan' (the complete plan source:
//     plan_created, plan_updated, plan_deleted, onboarding_draft_committed,
//     onboarding_draft_discarded all land here via createAuditLog).
//
//   - `strategy_events` — read for entity_type IN ('key_result','decision',
//     'agent_action') (the only source for these three; logStrategyEvent is
//     the writer, audit_logs has no rows for them).
//
// The hybrid read is the reconciliation for the pre-2026-05-17 state where
// `getStrategyCommits` queried only audit_logs and mostly returned plan rows
// because key_result / decision / agent_action writers never reached
// audit_logs. The two entity-type sets are disjoint, so no row appears
// twice — no dedup logic needed.
//
// Each commit has: a git-style SHA (first 6 chars of source row id), an
// author (Pace when actor_kind='pace' / source='pace' OR userId is the
// pace-system user), a human title, and a short diff summary.
//
// db path: uses the bypass form "../../../server/db" (rather than "../db") on
// purpose — server/lib/dashboard/__mocks__/db-stub.ts is aliased to "../db"
// by vitest.config.ts for pure-fn tests of sibling files; this helper hits
// the real db. See vitest.config.ts comment for the full story.

import { db } from "../../../server/db";
import { auditLogs, strategyEvents, users } from "../../../shared/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";

export interface StrategyCommit {
  id: string;
  sha: string; // first 6 chars of source row id
  when: Date;
  author: { id: string; name: string; isPace: boolean };
  title: string;
  diff: string; // human summary like '+1 plan' (derived from action + entity_type)
}

const AUDIT_LOG_ENTITY_TYPES = ["plan"] as const;
const STRATEGY_EVENT_ENTITY_TYPES = [
  "key_result",
  "decision",
  "agent_action",
] as const;

type NormalRow = {
  id: string;
  createdAt: Date;
  userId: string | null;
  entityType: string;
  action: string;
  isPaceHint: boolean;
};

export async function getStrategyCommits(
  workspaceId: string,
  limit = 10
): Promise<{ commits: StrategyCommit[] }> {
  const [auditRows, eventRows] = await Promise.all([
    db
      .select({
        id: auditLogs.id,
        createdAt: auditLogs.createdAt,
        userId: auditLogs.userId,
        entityType: auditLogs.entityType,
        action: auditLogs.action,
        actorKind: auditLogs.actorKind,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.workspaceId, workspaceId),
          inArray(
            auditLogs.entityType,
            AUDIT_LOG_ENTITY_TYPES as unknown as string[]
          )
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit),
    db
      .select({
        id: strategyEvents.id,
        createdAt: strategyEvents.createdAt,
        userId: strategyEvents.userId,
        entityType: strategyEvents.entityType,
        eventType: strategyEvents.eventType,
        source: strategyEvents.source,
        payload: strategyEvents.payload,
      })
      .from(strategyEvents)
      .where(
        and(
          eq(strategyEvents.workspaceId, workspaceId),
          inArray(
            strategyEvents.entityType,
            STRATEGY_EVENT_ENTITY_TYPES as unknown as string[]
          )
        )
      )
      .orderBy(desc(strategyEvents.createdAt))
      .limit(limit),
  ]);

  const normalAudit: NormalRow[] = auditRows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    userId: r.userId,
    entityType: r.entityType ?? "unknown",
    action: r.action ?? "changed",
    isPaceHint: r.actorKind === "pace",
  }));

  const normalEvents: NormalRow[] = eventRows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    userId: r.userId,
    entityType: r.entityType ?? "unknown",
    action: translateEventType(
      r.entityType ?? "",
      r.eventType,
      r.payload as { newStatus?: string } | null
    ),
    isPaceHint: r.source === "pace",
  }));

  // Merge both sources, sort newest-first with id tiebreaker for stable
  // ordering when two rows share a createdAt timestamp, slice to caller's
  // requested limit. Each query already capped its own scan to `limit`, so
  // the merge candidates are at most 2*limit.
  const merged = [...normalAudit, ...normalEvents]
    .sort((a, b) => {
      const t = b.createdAt.getTime() - a.createdAt.getTime();
      if (t !== 0) return t;
      return a.id < b.id ? 1 : -1;
    })
    .slice(0, limit);

  // Hydrate user info for non-Pace authors.
  const userIds = Array.from(
    new Set(merged.map((r) => r.userId).filter((id): id is string => !!id))
  );
  const userRows = userIds.length
    ? await db
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(inArray(users.id, userIds))
    : [];
  const userById = new Map(userRows.map((u) => [u.id, u.fullName]));

  const commits: StrategyCommit[] = merged.map((r) => {
    const isPace = r.isPaceHint || r.userId === PACE_SYSTEM_USER_ID;
    return {
      id: r.id,
      sha: r.id.slice(0, 6),
      when: r.createdAt,
      author: {
        id: r.userId ?? PACE_SYSTEM_USER_ID,
        name: isPace
          ? "Pace"
          : (r.userId && userById.get(r.userId)) || "Unknown",
        isPace,
      },
      title: titleFor(r.entityType, r.action),
      diff: diffFor(r.entityType, r.action),
    };
  });
  return { commits };
}

// Translates strategy_events event_type (enum) into the action string that
// titleFor/diffFor already understand. Keeps the title/diff functions
// table-of-origin-agnostic.
function translateEventType(
  entityType: string,
  eventType: string,
  payload: { newStatus?: string } | null
): string {
  if (entityType === "key_result") {
    if (eventType === "okr_created") return "created";
    if (eventType === "okr_modified") {
      // Modifications carry oldStatus/newStatus in payload only when the
      // modification was a status flip (per storage.ts:756). Other updates
      // (title, baseline, target, current value) leave the status fields out.
      return payload?.newStatus ? "status_changed" : "updated";
    }
  }
  if (entityType === "decision" && eventType === "decision_made") {
    return "captured";
  }
  if (entityType === "agent_action" && eventType === "initiative_completed") {
    return "executed";
  }
  return eventType;
}

function titleFor(entityType: string, action: string): string {
  // Plan
  if (entityType === "plan") {
    if (action === "created" || action === "plan_created")
      return "Created new strategy plan";
    if (action === "updated" || action === "plan_updated")
      return "Updated strategy plan";
    if (action === "deleted" || action === "plan_deleted")
      return "Deleted strategy plan";
    if (action === "status_changed") return "Changed plan status";
    if (action === "onboarding_draft_committed")
      return "Committed onboarding draft";
    if (action === "onboarding_draft_discarded")
      return "Discarded onboarding draft";
    // The two ways into a workspace with no interview (routes/onboarding.ts).
    if (action === "onboarding_quick_start_created")
      return "Created a plan from Key Results";
    if (action === "onboarding_sample_data_created")
      return "Created the sample plan";
  }
  // Key Result
  if (entityType === "key_result") {
    if (action === "status_changed") return "KR status updated";
    if (action === "created") return "Added new key result";
    if (action === "updated") return "Updated key result";
  }
  // Decision
  if (entityType === "decision") {
    if (action === "captured" || action === "created")
      return "Captured strategy decision";
    if (action === "updated") return "Updated strategy decision";
  }
  // Agent action
  if (entityType === "agent_action") {
    if (action === "executed") return "Pace executed action";
    if (action === "approved") return "Pace action approved";
    if (action === "rejected") return "Pace action rejected";
  }
  return `${entityType} · ${action}`;
}

function diffFor(entityType: string, action: string): string {
  if (entityType === "plan") {
    if (action === "deleted" || action === "plan_deleted") return "-1 plan";
    if (
      action === "created" ||
      action === "plan_created" ||
      action === "onboarding_quick_start_created" ||
      action === "onboarding_sample_data_created"
    )
      return "+1 plan";
    return "±1 plan";
  }
  if (entityType === "key_result") return action === "created" ? "+1 KR" : "±1 KR";
  if (entityType === "decision") return "+1 decision";
  if (entityType === "agent_action") return "+1 action";
  return `±1 ${entityType}`;
}
