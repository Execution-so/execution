/**
 * KR check-ins CSV export (Dashboard v3 — Task 13).
 *
 * Powers the "Export CSV" button on the Recent Check-ins card. Joins
 * `kr_checkins` → `key_results` → `objectives` → `plans` → `teams` (left)
 * and `users` (left, on KR ownerId) to produce a workspace-scoped, time-
 * ordered list of check-in rows with everything the CSV needs: KR title,
 * team name (null teamId → "Company"), owner full name (null ownerId →
 * "Unassigned"), the check-in's submitted value, KR target, KR status,
 * and the check-in createdAt.
 *
 * The KR `ownerId` column is NOT NULL in the schema so `ownerName` should
 * always resolve, but we left-join + treat null defensively in case of a
 * deleted user row. The plan→team join is LEFT because `plans.teamId` is
 * nullable (workspace-level plans).
 *
 * db path: uses the bypass form "../../../server/db" so vitest's "../db"
 * alias (which redirects to the in-memory stub for pure-fn tests of
 * sibling helpers) does not catch this file — the helper hits the real
 * Postgres. See vitest.config.ts for the full story.
 */
import { db } from "../../../server/db";
import {
  krCheckins,
  keyResults,
  objectives,
  plans,
  teams,
  users,
} from "../../../shared/schema";
import { desc, eq } from "drizzle-orm";

export interface CheckinExportRow {
  /** KR title; "" if null (defensive). */
  krTitle: string;
  /** Plan's team name; "Company" when plan has no teamId. */
  teamName: string;
  /** KR owner's fullName; "Unassigned" if the owner row is missing. */
  ownerName: string;
  /** Check-in value (newValue column on kr_checkins). Stringified decimal. */
  value: string;
  /** KR target. Stringified decimal. */
  target: string;
  /** KR status enum value. */
  status: string;
  /** Check-in createdAt as JS Date. */
  when: Date;
}

/**
 * Loads ALL check-ins for the workspace, newest-first. Used by the CSV
 * export endpoint. No pagination — the dashboard "Export CSV" action is
 * an explicit user choice for a finite, audit-style dataset, and CSV
 * consumers (Excel, Sheets) expect a complete export.
 *
 * If this ever needs an upper bound, prefer adding an opts.limit param
 * with a sensible default (e.g. 10_000) rather than splitting the
 * function — the SQL shape is identical.
 */
export async function getWorkspaceCheckinExportRows(
  workspaceId: string,
): Promise<CheckinExportRow[]> {
  const rows = await db
    .select({
      krTitle: keyResults.title,
      teamName: teams.name,
      ownerName: users.fullName,
      value: krCheckins.newValue,
      target: keyResults.target,
      status: keyResults.status,
      when: krCheckins.createdAt,
    })
    .from(krCheckins)
    .innerJoin(keyResults, eq(krCheckins.keyResultId, keyResults.id))
    .innerJoin(objectives, eq(keyResults.objectiveId, objectives.id))
    .innerJoin(plans, eq(objectives.planId, plans.id))
    .leftJoin(teams, eq(plans.teamId, teams.id))
    .leftJoin(users, eq(keyResults.ownerId, users.id))
    .where(eq(plans.workspaceId, workspaceId))
    .orderBy(desc(krCheckins.createdAt));

  return rows.map((r) => ({
    krTitle: r.krTitle ?? "",
    teamName: r.teamName ?? "Company",
    ownerName: r.ownerName ?? "Unassigned",
    value: r.value ?? "",
    target: r.target ?? "",
    status: r.status ?? "",
    when: r.when,
  }));
}

// ---------------------------------------------------------------------------
// CSV rendering
// ---------------------------------------------------------------------------

/**
 * RFC 4180-compatible field quoting. Wraps a field in double quotes if it
 * contains a comma, double quote, CR, or LF — and doubles any internal `"`
 * to escape it. Returns the bare string when no quoting is needed.
 */
export function csvQuote(s: string): string {
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const CHECKIN_CSV_HEADER = "kr,team,owner,value,target,status,when";

/**
 * Renders rows as a CSV string. Header always present; body is one line
 * per row, comma-separated, with `\n` line terminator (Excel/Sheets accept
 * `\n` and `\r\n` equivalently for ingest, and `\n` keeps the byte count
 * smaller for large exports).
 */
export function renderCheckinCsv(rows: CheckinExportRow[]): string {
  const body = rows.map((r) =>
    [
      csvQuote(r.krTitle),
      csvQuote(r.teamName),
      csvQuote(r.ownerName),
      csvQuote(r.value),
      csvQuote(r.target),
      csvQuote(r.status),
      r.when instanceof Date ? r.when.toISOString() : String(r.when ?? ""),
    ].join(","),
  );
  return [CHECKIN_CSV_HEADER, ...body].join("\n");
}
