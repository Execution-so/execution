import { isWorkspaceLocked } from "../billing/trial-manager";
import { formatInTimeZone } from "date-fns-tz";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { db } from "../../db";
import { cycles, tasks, teams, workspaces } from "@shared/schema";
import type { CycleView } from "@shared/tasks";

// ---- Date math (pure, no DB). Dates are YYYY-MM-DD strings. ----

const DAY_MS = 86_400_000;
const parse = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => fmt(new Date(parse(d).getTime() + n * DAY_MS));

export function workspaceToday(now: Date, timeZone: string): string {
  return formatInTimeZone(now, timeZone, "yyyy-MM-dd");
}

export function firstCycleStart(today: string, startDay: number): string {
  const back = (parse(today).getUTCDay() - startDay + 7) % 7;
  return addDays(today, -back);
}

export function cycleEnd(startsOn: string, weeks: number): string {
  return addDays(startsOn, weeks * 7 - 1);
}

export function nextCycleStart(endsOn: string): string {
  return addDays(endsOn, 1);
}

// Decision D10: stretch to the day before the first newStartDay on or after startsOn + weeks*7.
export function stretchedCycleEnd(startsOn: string, weeks: number, newStartDay: number): string {
  const nominal = addDays(startsOn, weeks * 7);
  const forward = (newStartDay - parse(nominal).getUTCDay() + 7) % 7;
  return addDays(nominal, forward - 1);
}

// ---- Reads. Cycles never import task storage (storage reads cycles). ----

/** True for an IANA zone the runtime knows, such as Europe/Amsterdam. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function workspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: workspaces.timezone })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  // A zone stored before the workspace route checked it would make every date read throw.
  return row?.timezone && isTimeZone(row.timezone) ? row.timezone : "UTC";
}

export async function currentCycleId(teamId: string, workspaceId: string): Promise<string | null> {
  return cycleOn(teamId, workspaceId, workspaceToday(new Date(), await workspaceTimeZone(workspaceId)));
}

async function cycleOn(teamId: string, workspaceId: string, today: string): Promise<string | null> {
  const [row] = await db
    .select({ id: cycles.id })
    .from(cycles)
    .where(
      and(
        eq(cycles.teamId, teamId),
        eq(cycles.workspaceId, workspaceId),
        lte(cycles.startsOn, today),
        gte(cycles.endsOn, today),
      ),
    )
    .orderBy(cycles.number)
    .limit(1);
  return row?.id ?? null;
}

export async function cycleStats(cycleId: string, workspaceId: string): Promise<CycleView["stats"]> {
  const [row] = await db
    .select({
      total: sql<number>`count(*) filter (where ${tasks.status} <> 'cancelled')::int`,
      done: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
      cancelled: sql<number>`count(*) filter (where ${tasks.status} = 'cancelled')::int`,
      unlinked: sql<number>`count(*) filter (where ${tasks.status} <> 'cancelled' and ${tasks.initiativeId} is null)::int`,
    })
    .from(tasks)
    .where(and(eq(tasks.cycleId, cycleId), eq(tasks.workspaceId, workspaceId)));
  return row;
}

// ---- Job. Owns every cycle date (ruling R-D): safe to call at any time, idempotent. ----

const OPEN_STATUSES = ["backlog", "todo", "in_progress"] as const;

/**
 * Makes sure the current and next cycle exist, and realigns cycles not yet
 * started to the team's current settings. A started cycle is never changed,
 * and rows are updated in place so cycle numbers stay stable.
 */
export async function ensureCyclesForTeam(teamId: string, workspaceId: string, now: Date): Promise<void> {
  const [team] = await db
    .select({ weeks: teams.cycleWeeks, startDay: teams.cycleStartDay })
    .from(teams)
    .where(and(eq(teams.id, teamId), eq(teams.workspaceId, workspaceId)))
    .limit(1);
  if (!team?.weeks) return;
  const { weeks } = team;
  const startDay = team.startDay ?? 1;
  const today = workspaceToday(now, await workspaceTimeZone(workspaceId));

  const rows = await db
    .select({ id: cycles.id, number: cycles.number, startsOn: cycles.startsOn, endsOn: cycles.endsOn })
    .from(cycles)
    .where(and(eq(cycles.teamId, teamId), eq(cycles.workspaceId, workspaceId)))
    .orderBy(cycles.number);
  const last = rows.filter((c) => c.startsOn <= today).at(-1);
  const base = last?.number ?? 0;

  let start: string;
  let slots: number;
  if (last && last.endsOn >= today) {
    start = nextCycleStart(last.endsOn);
    slots = 1;
  } else {
    // D9: nothing running, so the current cycle starts on the most recent start day (never overlapping the last one).
    const fresh = firstCycleStart(today, startDay);
    start = last && nextCycleStart(last.endsOn) > fresh ? nextCycleStart(last.endsOn) : fresh;
    slots = 2;
  }
  slots = Math.max(slots, rows.filter((c) => c.number > base).length);

  for (let i = 0; i < slots; i++) {
    const number = base + 1 + i;
    const endsOn =
      parse(start).getUTCDay() === startDay ? cycleEnd(start, weeks) : stretchedCycleEnd(start, weeks, startDay);
    const row = rows.find((c) => c.number === number);
    if (!row) {
      await db
        .insert(cycles)
        .values({ workspaceId, teamId, number, startsOn: start, endsOn })
        .onConflictDoNothing({ target: [cycles.teamId, cycles.number] });
    } else if (row.startsOn !== start || row.endsOn !== endsOn) {
      await db
        .update(cycles)
        .set({ startsOn: start, endsOn })
        .where(and(eq(cycles.id, row.id), eq(cycles.workspaceId, workspaceId), gt(cycles.startsOn, today)));
    }
    start = nextCycleStart(endsOn);
  }
}

/** Moves open tasks from this team's ended cycles into its current cycle. Status and initiative are untouched. */
export async function rollOverTeam(teamId: string, workspaceId: string, today: string): Promise<{ moved: number }> {
  const current = await cycleOn(teamId, workspaceId, today);
  if (!current) return { moved: 0 };
  const ended = db
    .select({ id: cycles.id })
    .from(cycles)
    .where(and(eq(cycles.teamId, teamId), eq(cycles.workspaceId, workspaceId), lt(cycles.endsOn, today)));
  const moved = await db
    .update(tasks)
    .set({ cycleId: current })
    .where(
      and(eq(tasks.workspaceId, workspaceId), inArray(tasks.cycleId, ended), inArray(tasks.status, [...OPEN_STATUSES])),
    )
    .returning({ id: tasks.id });
  return { moved: moved.length };
}

/** Cycles just turned on: the team's Todo and In progress tasks with no cycle join the current one, so the board is not empty. */
export async function adoptOpenTasks(teamId: string, workspaceId: string): Promise<{ moved: number }> {
  const current = await currentCycleId(teamId, workspaceId);
  if (!current) return { moved: 0 };
  const moved = await db
    .update(tasks)
    .set({ cycleId: current })
    .where(
      and(
        eq(tasks.teamId, teamId),
        eq(tasks.workspaceId, workspaceId),
        isNull(tasks.cycleId),
        inArray(tasks.status, ["todo", "in_progress"]),
      ),
    )
    .returning({ id: tasks.id });
  return { moved: moved.length };
}

let running: Promise<void> | null = null;

/** Every team with cycles on: ensure, then roll over. Single flight. `workspaceId` scopes a test run. */
export function runCycleJob(now = new Date(), workspaceId?: string): Promise<void> {
  running ??= cycleJob(now, workspaceId).finally(() => {
    running = null;
  });
  return running;
}

async function cycleJob(now: Date, workspaceId?: string): Promise<void> {
  try {
    const rows = await db
      .select({
        teamId: teams.id,
        workspaceId: teams.workspaceId,
        timezone: workspaces.timezone,
        subscriptionTier: workspaces.subscriptionTier,
        trialEndsAt: workspaces.trialEndsAt,
        trialConverted: workspaces.trialConverted,
        stripeSubscriptionStatus: workspaces.stripeSubscriptionStatus,
      })
      .from(teams)
      .innerJoin(workspaces, eq(workspaces.id, teams.workspaceId))
      .where(and(isNotNull(teams.cycleWeeks), workspaceId ? eq(teams.workspaceId, workspaceId) : undefined));
    for (const row of rows) {
      // A locked workspace's board stays as its members left it (D9).
      if (isWorkspaceLocked(row, now)) continue;
      try {
        await ensureCyclesForTeam(row.teamId, row.workspaceId, now);
        await rollOverTeam(row.teamId, row.workspaceId, workspaceToday(now, row.timezone || "UTC"));
      } catch (err) {
        console.error(`Cycle job failed for team ${row.teamId}:`, err);
      }
    }
  } catch (err) {
    console.error("Cycle job failed:", err);
  }
}
