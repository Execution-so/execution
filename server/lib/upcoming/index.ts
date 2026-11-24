import { getUserTeams, getUserVisiblePlans } from "../../storage";
import { mergeAndRank, type UpcomingItemRow, type UpcomingItemType } from "./merge-and-rank";
import {
  selectUpcomingMilestones,
  selectUpcomingCheckinsDue,
  selectUpcomingPlanReviews,
} from "./queries";
import { formatUpcomingWhen } from "./format-when";

export type { UpcomingItemType };

/** Public-facing shape consumed by the React component (`UpcomingItem`). */
export interface UpcomingItem {
  id: string;
  title: string;
  type: UpcomingItemType;
  when: string;
  teamLabel?: string;
  href: string;
}

const WINDOW_DAYS = 7;

/**
 * Compute the UpcomingCard feed for a workspace. Scopes reads via
 * `getUserVisiblePlans` (and team-visibility for the initiative source) so
 * viewer/editor roles don't see plan/KR titles they can't access elsewhere.
 *
 * Three queries run in parallel via Promise.allSettled. A single rejected
 * source becomes [] for the merge - the card degrades gracefully.
 */
export async function getWorkspaceUpcoming(
  workspaceId: string,
  userId: string,
  workspaceRole: string,
  now: Date = new Date(),
): Promise<UpcomingItem[]> {
  const until = new Date(now.getTime() + WINDOW_DAYS * 86400_000);

  // Compute visibility scope once.
  const [visiblePlans, userTeams] = await Promise.all([
    getUserVisiblePlans(workspaceId, userId, workspaceRole),
    getUserTeams(userId, workspaceId),
  ]);
  const visiblePlanIds = visiblePlans.map((p: { id: string }) => p.id);
  const visibleTeamIds = userTeams.map((ut: { team: { id: string } }) => ut.team.id);

  const [m, c, r] = await Promise.allSettled([
    selectUpcomingMilestones(workspaceId, userId, workspaceRole, visibleTeamIds, now, until),
    selectUpcomingCheckinsDue(visiblePlanIds, now, until),
    selectUpcomingPlanReviews(visiblePlanIds, now, until),
  ]);

  const milestones = m.status === "fulfilled" ? m.value : [];
  const checkins   = c.status === "fulfilled" ? c.value : [];
  const reviews    = r.status === "fulfilled" ? r.value : [];

  for (const x of [m, c, r]) {
    if (x.status === "rejected") {
      console.error("[upcoming] source failed", x.reason);
    }
  }

  const rows: UpcomingItemRow[] = mergeAndRank(milestones, checkins, reviews);

  return rows.map(row => ({
    id: row.id,
    title: row.title,
    type: row.type,
    when: formatUpcomingWhen(row.dueAt, now),
    teamLabel: row.teamLabel ?? undefined,
    href: row.href,
  }));
}
