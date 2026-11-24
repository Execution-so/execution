import type { ToolContext, ReadToolResult } from "../tools/types";
import { getWorkspaceRecentCheckins } from "../../../storage";

export interface GetRecentCheckinsInput {
  keyResultId?: string;
  ownerId?: string;
  since?: string;
  limit?: number;
}

export interface RecentCheckinRow {
  id: string;
  keyResultId: string;
  keyResultTitle: string;
  value: number;
  previousValue: number | null;
  delta: number | null;
  note: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
}

export type GetRecentCheckinsOutput = ReadToolResult<RecentCheckinRow[]>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_SINCE_DAYS = 30;

/**
 * Phase 4 — get_recent_checkins.
 *
 * Workspace-wide check-in feed with optional KR / author / since-date filters.
 * Defaults: 30-day window, top 20 rows (cap 100). Returns `delta` and
 * `previousValue` so Pace can answer "is progress accelerating?" without
 * re-fetching parent KRs.
 *
 * D5 codex finding #4: storage row field names (`krTitle`/`newValue`/
 * `comment`/`userId`/`ownerName`) differ from the output contract names
 * (`keyResultTitle`/`value`/`note`/`authorId`/`authorName`). Mapping happens
 * here, not in storage, so existing consumers of `getWorkspaceRecentCheckins`
 * (dashboard-narrative, momentum page) are unaffected.
 */
export async function getRecentCheckins(
  input: GetRecentCheckinsInput,
  ctx: ToolContext,
): Promise<GetRecentCheckinsOutput> {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const sinceDays = input.since
    ? Math.max(
        1,
        Math.ceil((Date.now() - new Date(input.since).getTime()) / (24 * 60 * 60 * 1000)),
      )
    : DEFAULT_SINCE_DAYS;

  const opts: { keyResultId?: string; ownerId?: string } = {};
  if (input.keyResultId) opts.keyResultId = input.keyResultId;
  if (input.ownerId) opts.ownerId = input.ownerId;

  const rows = await getWorkspaceRecentCheckins(ctx.workspaceId, limit, sinceDays, opts);

  const data: RecentCheckinRow[] = rows.map((r) => ({
    id: r.id,
    keyResultId: r.keyResultId,
    keyResultTitle: r.krTitle,
    value: Number(r.newValue),
    previousValue: r.previousValue !== null ? Number(r.previousValue) : null,
    delta: r.previousValue !== null ? Number(r.newValue) - Number(r.previousValue) : null,
    note: r.comment,
    authorId: r.userId,
    // `ownerName` is historically misnamed in storage — it's the check-in
    // AUTHOR's name (krCheckins.userId join), not the KR owner.
    authorName: r.ownerName,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : r.createdAt.toISOString(),
  }));

  const result: GetRecentCheckinsOutput = { status: "ok", data };
  if (data.length >= limit) {
    result.truncation = {
      returned: data.length,
      hint: `Returned ${data.length} check-ins (cap). Narrow by keyResultId, ownerId, or since to see fewer.`,
    };
  }
  return result;
}
