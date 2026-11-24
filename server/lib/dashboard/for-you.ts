/**
 * Pure helpers for the "For you" rail on the team dashboard (Phase 3b).
 * No database imports — all inputs are passed in so helpers remain unit-testable.
 */

// ---------------------------------------------------------------------------
// Task 1: isOverdue
// ---------------------------------------------------------------------------

export const DEFAULT_CADENCE_DAYS = 7;

const CALIBRATION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns true when the KR's latest check-in is older than `cadenceDays`,
 * OR when there's never been a check-in AND the plan started more than
 * `cadenceDays` ago.
 *
 * Calibration window: a brand-new plan (created within the last 7 days) is
 * never overdue. This prevents the day-0 dashboard from greeting fresh
 * signups with "10 overdue KRs" before they've had a chance to log a single
 * check-in.
 */
export function isOverdue(
  lastCheckinAt: Date | null,
  planStartDate: Date,
  planCreatedAt: Date,
  cadenceDays: number,
  now: Date,
): boolean {
  const planAgeDays = (now.getTime() - planCreatedAt.getTime()) / DAY_MS;
  if (planAgeDays < CALIBRATION_DAYS) return false;

  const cadenceMs = cadenceDays * DAY_MS;
  const reference = lastCheckinAt ?? planStartDate;
  return now.getTime() - reference.getTime() > cadenceMs;
}

// ---------------------------------------------------------------------------
// Task 2: dueWithin
// ---------------------------------------------------------------------------

/**
 * Returns `{ dueInDays }` when a KR is due within `windowDays` but not yet
 * overdue. Returns `null` when already overdue, not yet due within the window,
 * or never checked in (caller uses `isOverdue` for the never-checked-in case).
 */
export function dueWithin(
  lastCheckinAt: Date | null,
  cadenceDays: number,
  windowDays: number,
  now: Date,
): { dueInDays: number } | null {
  if (!lastCheckinAt) return null;
  const cadenceMs = cadenceDays * DAY_MS;
  const dayMs = DAY_MS;
  const nextDueAt = lastCheckinAt.getTime() + cadenceMs;
  const dueInMs = nextDueAt - now.getTime();
  if (dueInMs < 0) return null;
  // ceil for the window guard: a check-in hours ago counts as "still within
  // cadence", so don't surface it as "due soon" when cadence == window.
  const dueInDaysCeil = Math.ceil(dueInMs / dayMs);
  if (dueInDaysCeil >= windowDays) return null;
  // floor for the user-visible countdown ("2 days remaining").
  const dueInDays = Math.floor(dueInMs / dayMs);
  return { dueInDays };
}

// ---------------------------------------------------------------------------
// Task 3: canApproveAction
// ---------------------------------------------------------------------------

export interface CanApproveUser {
  workspaceRole: "owner" | "admin" | "editor" | "viewer";
}

export interface CanApproveAction {
  id: string;
  teamId: string | null;
  status: string;
  /** `action_payload.source`; 'nightly_cycle' rows are owner-only (F3 17A). */
  source?: string | null;
}

export interface CanApproveRole {
  teamId: string;
  role: "lead" | "editor" | "viewer";
}

import { isNightlyCard, canActOnNightlyCard } from "../agents/nightly-card";

/**
 * Returns true when the given user is allowed to approve an agent action.
 * Nightly cards (F3 17A) are owner-only. Otherwise workspace owners and
 * admins can approve any action. Team leads can approve
 * actions scoped to their team. Editors and viewers cannot approve.
 */
export function canApproveAction(
  user: CanApproveUser,
  action: CanApproveAction,
  userTeamRoles: CanApproveRole[],
): boolean {
  if (isNightlyCard(action)) return canActOnNightlyCard(user.workspaceRole);
  if (user.workspaceRole === "owner" || user.workspaceRole === "admin") {
    return true;
  }
  if (!action.teamId) return false;
  return userTeamRoles.some(
    (r) => r.teamId === action.teamId && r.role === "lead",
  );
}

// ---------------------------------------------------------------------------
// Task 9: computeForYou aggregator
// ---------------------------------------------------------------------------

import {
  listUserOwnedKRsWithCadence,
  listUserOwnedActiveInitiatives,
  listPendingApprovalsForUser,
  listUnreadMentionsForUser,
  listUserRelevantInsights,
  getUserTeamsWithRoles,
} from "../../storage";

export interface ForYouOverdueItem {
  krId: string;
  krTitle: string;
  planId: string;
  planName: string;
  overdueByDays: number;
}
export interface ForYouDueSoonItem {
  krId: string;
  krTitle: string;
  planId: string;
  planName: string;
  dueInDays: number;
}
export interface ForYouInitiativeItem {
  id: string;
  title: string;
  status: "not_started" | "in_progress" | "blocked";
  teamColor: string | null;
}
export interface ForYouApprovalItem {
  id: string;
  actionType: string;
  linkedInitiativeId: string | null;
  linkedKeyResultId: string | null;
  proposerName: string | null;
  /** F3 3A: lets the rail read a nightly card through the shared label map. */
  source?: string | null;
  observation?: string | null;
  expiresAt: string;
}
export interface ForYouMentionItem {
  id: string;
  title: string;
  snippet: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: string;
}
export interface ForYouNudgeItem {
  id: string;
  title: string;
  severity: "low" | "medium" | "high";
  relatedEntityType: string | null;
  relatedEntityId: string | null;
}

export interface ForYouMeta {
  /** ISO date string. The plan's createdAt timestamp the dashboard should use to compute calibration window state. */
  planCreatedAt: string | null;
  /** True when the workspace has at least one integration with status='active'. */
  hasAnyIntegration: boolean;
  /**
   * Per design-review D4: the most-recently-connected integration's type + timestamp,
   * if any integration was connected within the last 60s. Used by the dashboard to
   * fire a one-time Sonner toast acknowledging the connection ("Pace can see your
   * GitHub now."). null when no recent connection.
   */
  recentlyConnectedIntegration: {
    type: string;        // e.g. "github" | "jira" | "linear" — matches integrationType enum
    connectedAt: string; // ISO date string
  } | null;
}

export interface ForYouPayload {
  overdue:         { items: ForYouOverdueItem[]; count: number };
  needsApproval:   { items: ForYouApprovalItem[]; count: number };
  mentions:        { items: ForYouMentionItem[]; count: number };
  dueSoon:         { items: ForYouDueSoonItem[]; count: number };
  yourInitiatives: { items: ForYouInitiativeItem[]; count: number };
  nudges:          { items: ForYouNudgeItem[]; count: number };
  totalUnread:     number;
  meta:            ForYouMeta;
}

export async function computeForYou(
  workspaceId: string,
  userId: string,
  user: CanApproveUser,
  limit: number = 5,
): Promise<ForYouPayload> {
  const now = new Date();

  const [krs, initiativesRows, approvalsRaw, mentions, nudges, userRoles] =
    await Promise.all([
      listUserOwnedKRsWithCadence(workspaceId, userId),
      listUserOwnedActiveInitiatives(workspaceId, userId, limit),
      listPendingApprovalsForUser(workspaceId, 20),
      listUnreadMentionsForUser(userId, workspaceId, limit),
      listUserRelevantInsights(workspaceId, userId, limit),
      getUserTeamsWithRoles(userId, workspaceId),
    ]);

  const overdueAll: ForYouOverdueItem[] = [];
  const dueSoonAll: ForYouDueSoonItem[] = [];
  for (const k of krs) {
    if (isOverdue(k.lastCheckinAt, k.planStartDate, k.planCreatedAt, k.cadenceDays, now)) {
      const ref = k.lastCheckinAt ?? k.planStartDate;
      const overdueByDays = Math.floor(
        (now.getTime() - ref.getTime()) / DAY_MS - k.cadenceDays,
      );
      overdueAll.push({
        krId: k.id,
        krTitle: k.title,
        planId: k.planId,
        planName: k.planName,
        overdueByDays: Math.max(0, overdueByDays),
      });
      continue;
    }
    const soon = dueWithin(k.lastCheckinAt, k.cadenceDays, 7, now);
    if (soon) {
      dueSoonAll.push({
        krId: k.id,
        krTitle: k.title,
        planId: k.planId,
        planName: k.planName,
        dueInDays: soon.dueInDays,
      });
    }
  }
  overdueAll.sort((a, b) => b.overdueByDays - a.overdueByDays);
  dueSoonAll.sort((a, b) => a.dueInDays - b.dueInDays);

  // Filter approvals to those this user is permitted to approve.
  const approvalsFiltered = approvalsRaw.filter((a) => {
    const teamId = a.initiativeTeamId ?? a.krTeamId ?? null;
    return canApproveAction(
      user,
      { id: a.id, teamId, status: "proposed", source: a.source },
      userRoles,
    );
  });

  const overdue = { items: overdueAll.slice(0, limit), count: overdueAll.length };
  const dueSoon = { items: dueSoonAll.slice(0, limit), count: dueSoonAll.length };
  const needsApproval = {
    items: approvalsFiltered.slice(0, limit).map((a) => ({
      id: a.id,
      actionType: a.actionType,
      linkedInitiativeId: a.linkedInitiativeId,
      linkedKeyResultId: a.linkedKeyResultId,
      proposerName: a.proposerName,
      source: a.source,
      observation: a.observation,
      expiresAt: a.expiresAt.toISOString(),
    })),
    count: approvalsFiltered.length,
  };
  const mentionsOut = {
    items: mentions.map((m) => ({
      id: m.id,
      title: m.title,
      snippet: m.message,
      relatedEntityType: m.relatedEntityType,
      relatedEntityId: m.relatedEntityId,
      createdAt: m.createdAt.toISOString(),
    })),
    count: mentions.length,
  };
  const yourInitiatives = {
    items: initiativesRows.map((i) => ({
      id: i.id,
      title: i.title,
      status: i.status,
      teamColor: i.teamColor,
    })),
    count: initiativesRows.length,
  };
  const nudgesOut = {
    items: nudges.map((n) => ({
      id: n.id,
      title: n.title,
      severity: n.severity,
      relatedEntityType: n.relatedEntityType,
      relatedEntityId: n.relatedEntityId,
    })),
    count: nudges.length,
  };

  const totalUnread =
    overdue.count +
    needsApproval.count +
    mentionsOut.count +
    dueSoon.count +
    yourInitiatives.count +
    nudgesOut.count;

  return {
    overdue,
    needsApproval,
    mentions: mentionsOut,
    dueSoon,
    yourInitiatives,
    nudges: nudgesOut,
    totalUnread,
    // Route layer replaces this with live-fetched values. Stub ensures the
    // type is always satisfied even in unit tests that call computeForYou directly.
    meta: {
      planCreatedAt: null,
      hasAnyIntegration: false,
      recentlyConnectedIntegration: null,
    },
  };
}
