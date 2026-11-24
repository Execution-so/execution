/**
 * Overdue Initiatives — pure-ish dashboard helper.
 *
 * Surfaces active initiatives whose endDate has passed without being
 * completed/cancelled. Lives separately from the Drift Radar composite —
 * overdue tracks plan-vs-reality (did we hit the date we set?), drift
 * tracks engagement (is anyone working on this?). Different signals, both
 * relevant to leadership.
 */

import { db } from "../../db";
import { initiatives, users } from "@shared/schema";
import { and, eq, lt, inArray, asc, desc } from "drizzle-orm";

type InitiativeStatus =
  (typeof initiatives.status.enumValues)[number];

export interface OverdueInitiativeItem {
  id: string;
  title: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  status: string;
  endDate: string;
  daysOverdue: number;
}

export interface OverdueInitiativesResult {
  count: number;
  items: OverdueInitiativeItem[];
}

const ACTIVE_STATUSES: readonly InitiativeStatus[] = [
  "not_started",
  "in_progress",
  "blocked",
];

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/**
 * Compute days from `endDate` to `today`. Always positive for past dates.
 * Uses date math (not full timestamp) so a row that was due "yesterday"
 * reads as 1 day overdue regardless of when in the day the query runs.
 */
export function daysOverdue(endDate: string, now: Date): number {
  const due = new Date(endDate);
  const ms = now.getTime() - due.getTime();
  return Math.max(0, Math.floor(ms / MS_PER_DAY));
}

/**
 * Returns the count of overdue active initiatives in the workspace plus the
 * top N (default 5) ordered by days-overdue descending. Joined to `users`
 * for owner display fields so the card can render names + avatars without
 * a second round-trip.
 */
export async function getOverdueInitiatives(
  workspaceId: string,
  opts: { limit?: number; now?: Date } = {},
): Promise<OverdueInitiativesResult> {
  const limit = opts.limit ?? 5;
  const now = opts.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);

  const rows = await db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      status: initiatives.status,
      endDate: initiatives.endDate,
      ownerId: initiatives.ownerId,
      ownerName: users.fullName,
      ownerAvatarUrl: users.avatarUrl,
    })
    .from(initiatives)
    .leftJoin(users, eq(users.id, initiatives.ownerId))
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        inArray(initiatives.status, ACTIVE_STATUSES),
        lt(initiatives.endDate, todayIso),
      ),
    )
    .orderBy(asc(initiatives.endDate), desc(initiatives.createdAt));

  const items: OverdueInitiativeItem[] = rows.slice(0, limit).map((r) => ({
    id: r.id,
    title: r.title,
    ownerName: r.ownerName,
    ownerAvatarUrl: r.ownerAvatarUrl,
    status: r.status,
    endDate: r.endDate,
    daysOverdue: daysOverdue(r.endDate, now),
  }));

  return { count: rows.length, items };
}
