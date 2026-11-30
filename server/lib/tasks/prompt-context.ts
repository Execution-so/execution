// Lines for Pace's system prompt: the current cycle per team, the user's open tasks,
// and initiatives whose tasks are all done. Four grouped queries (D6).
import { and, asc, desc, eq, gte, isNotNull, lt, lte, notInArray, sql } from "drizzle-orm";
import { db } from "../../db";
import { cycles, initiatives, tasks, teams } from "@shared/schema";
import { formatTaskKey } from "@shared/tasks";
import { isTimeZone, workspaceToday } from "./cycles";
import { sanitizeForPrompt } from "../prompt-sanitizer";

const OPEN_TASK_LIMIT = 10;
const TITLE_CAP = 120;
// Titles are user text: one line, capped, and no double quote that could close the quoted title.
// sanitizeForPrompt swaps angle brackets, so a title cannot close the <task_context> tag.
const safeTitle = (t: string) =>
  sanitizeForPrompt(t, TITLE_CAP).replace(/"/g, "'");

export async function buildTaskPromptContext(workspaceId: string, userId: string,
  timeZone?: string | null,
): Promise<string[]> {
  const today = workspaceToday(new Date(), timeZone && isTimeZone(timeZone) ? timeZone : "UTC");
  // A team's newest finished cycle (ties: highest number).
  const lastCycle = db
    .selectDistinctOn([cycles.teamId], {
      id: cycles.id,
      teamId: cycles.teamId,
      number: cycles.number,
      startsOn: cycles.startsOn,
      endsOn: cycles.endsOn,
    })
    .from(cycles)
    .where(and(eq(cycles.workspaceId, workspaceId), lt(cycles.endsOn, today)))
    .orderBy(cycles.teamId, desc(cycles.endsOn), desc(cycles.number))
    .as("last");
  const [cycleRows, openRows, doneRows, lastRows] = await Promise.all([
    db
      .select({
        key: teams.taskKey,
        team: teams.name,
        number: cycles.number,
        startsOn: cycles.startsOn,
        endsOn: cycles.endsOn,
        total: sql<number>`count(${tasks.id}) filter (where ${tasks.status} <> 'cancelled')::int`,
        done: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
        unlinked: sql<number>`count(*) filter (where ${tasks.status} <> 'cancelled' and ${tasks.initiativeId} is null)::int`,
      })
      .from(teams)
      .innerJoin(
        cycles,
        and(eq(cycles.teamId, teams.id), lte(cycles.startsOn, today), gte(cycles.endsOn, today)),
      )
      .leftJoin(tasks, eq(tasks.cycleId, cycles.id))
      .where(and(eq(teams.workspaceId, workspaceId), isNotNull(teams.cycleWeeks)))
      .groupBy(teams.id, cycles.id)
      .orderBy(asc(teams.name)),
    db
      .select({ key: teams.taskKey, number: tasks.number, title: tasks.title, status: tasks.status, priority: tasks.priority })
      .from(tasks)
      .innerJoin(teams, eq(teams.id, tasks.teamId))
      .where(
        and(eq(tasks.workspaceId, workspaceId), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])),
      )
      // Enum declaration order is the priority order (urgent first).
      .orderBy(asc(tasks.priority), asc(tasks.number))
      .limit(OPEN_TASK_LIMIT),
    db
      .select({
        title: initiatives.title,
        status: initiatives.status,
        done: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
      })
      .from(initiatives)
      .innerJoin(tasks, eq(tasks.initiativeId, initiatives.id))
      .where(and(eq(initiatives.workspaceId, workspaceId), notInArray(initiatives.status, ["completed", "cancelled"])))
      .groupBy(initiatives.id)
      .having(
        sql`count(*) filter (where ${tasks.status} = 'done') > 0 and count(*) filter (where ${tasks.status} not in ('done', 'cancelled')) = 0`,
      )
      .orderBy(asc(initiatives.title)),
    db
      .select({
        key: teams.taskKey,
        team: teams.name,
        number: lastCycle.number,
        startsOn: lastCycle.startsOn,
        endsOn: lastCycle.endsOn,
        done: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
        unlinked: sql<number>`count(*) filter (where ${tasks.status} = 'done' and ${tasks.initiativeId} is null)::int`,
      })
      .from(lastCycle)
      .innerJoin(teams, and(eq(teams.id, lastCycle.teamId), isNotNull(teams.cycleWeeks)))
      .leftJoin(tasks, and(eq(tasks.cycleId, lastCycle.id), eq(tasks.workspaceId, workspaceId)))
      .groupBy(teams.id, lastCycle.id, lastCycle.number, lastCycle.startsOn, lastCycle.endsOn)
      .orderBy(asc(teams.name)),
  ]);

  return [
    ...cycleRows.map(
      (c) =>
        `- ${safeTitle(c.key ?? c.team)} cycle ${c.number} (${c.startsOn} to ${c.endsOn}): ${c.done} of ${c.total} done, ${c.unlinked} link to no initiative`,
    ),
    ...lastRows.map((c) => {
      const label = c.key ? `${safeTitle(c.key)} (${safeTitle(c.team)})` : safeTitle(c.team);
      const head = `- ${label} last cycle ${c.number} (${c.startsOn} to ${c.endsOn}): ${c.done} done`;
      return c.done > 0 ? `${head}, ${c.unlinked} of them link to no initiative` : head;
    }),
    ...openRows.map((t) => `- ${formatTaskKey(t.key ?? "", t.number)} "${safeTitle(t.title)}" ${t.status}, ${t.priority}`),
    ...doneRows.map((i) => `- "${safeTitle(i.title)}": all ${i.done} tasks done, initiative still ${i.status}`),
  ];
}
