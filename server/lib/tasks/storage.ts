// Workspace-scoped task and comment storage. Every read and write filters by
// workspaceId; a row from another workspace is "not found", never "forbidden".
import { and, asc, count, desc, eq, getTableColumns, gte, inArray, isNotNull, isNull, lt, lte, ne, sql, type SQL } from "drizzle-orm";
import { lockAgentForWrite } from "../agent-members/storage";
import type { z } from "zod";
import { db } from "../../db";
import { cycles, initiatives, taskComments, tasks, teams, type Task, type TaskComment } from "@shared/schema";
import {
  formatTaskKey,
  parseTaskKey,
  suggestTaskKey,
  type createTaskSchema,
  type TaskStatus,
  type TaskView,
  type updateTaskSchema,
} from "@shared/tasks";
import { getInitiativeInWorkspace } from "../../storage-scoped";
import { findNonWorkspaceMembers, keepAssignableInTx } from "../workspace/validate-members";
import { currentCycleId, workspaceTimeZone, workspaceToday } from "./cycles";

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A write by an agent member: only its own tasks, only while it is still an
 * active member above viewer, and its audit row in the same transaction, so a
 * change is never saved without one.
 */
export interface AgentWrite<T> {
  userId: string;
  audit: (tx: Tx, result: T) => Promise<unknown>;
}
type CreateTaskInput = z.infer<typeof createTaskSchema>;
type UpdateTaskPatch = z.infer<typeof updateTaskSchema>;

// Statuses that put a task in the team's current cycle when cycles are on. Done
// counts too: a task made or moved straight to Done was done in this cycle, and
// with no cycle it never shows on the default Current cycle board.
const IN_CYCLE: TaskStatus[] = ["todo", "in_progress", "done"];
const KEY_RETRIES = 3;

// ---- Views (task row + key + initiative title) ----

const viewColumns = { ...getTableColumns(tasks), teamKey: teams.taskKey, initiativeTitle: initiatives.title };

function selectViews(ex: typeof db | Tx, where: SQL | undefined) {
  return ex
    .select(viewColumns)
    .from(tasks)
    .innerJoin(teams, eq(teams.id, tasks.teamId))
    .leftJoin(initiatives, eq(initiatives.id, tasks.initiativeId))
    .where(where)
    .$dynamic();
}

function toView({ teamKey, ...row }: Task & { teamKey: string | null; initiativeTitle: string | null }): TaskView {
  return { ...row, key: formatTaskKey(teamKey ?? "", row.number) };
}

async function viewById(ex: typeof db | Tx, id: string): Promise<TaskView> {
  const [row] = await selectViews(ex, eq(tasks.id, id)).limit(1);
  return toView(row);
}

// ---- Reference checks ----

async function checkRefs(
  workspaceId: string,
  teamId: string,
  refs: { assigneeId?: string | null; initiativeId?: string | null; cycleId?: string | null },
  currentAssigneeId: string | null = null,
): Promise<void> {
  if (refs.assigneeId && (await findNonWorkspaceMembers(workspaceId, [refs.assigneeId], [currentAssigneeId])).length > 0) {
    throw new NotFoundError("Assignee not found");
  }
  if (refs.initiativeId && !(await getInitiativeInWorkspace(refs.initiativeId, workspaceId))) {
    throw new NotFoundError("Initiative not found");
  }
  if (refs.cycleId) {
    const [cycle] = await db
      .select({ id: cycles.id })
      .from(cycles)
      .where(and(eq(cycles.id, refs.cycleId), eq(cycles.workspaceId, workspaceId), eq(cycles.teamId, teamId)))
      .limit(1);
    if (!cycle) throw new NotFoundError("Cycle not found");
  }
}

function isTaskKeyClash(err: unknown): boolean {
  const e = ((err as { cause?: unknown })?.cause ?? err) as { code?: string; constraint?: string };
  return e?.code === "23505" && e?.constraint === "team_workspace_task_key_unique";
}

// ---- Initiative progress (D3) ----

export async function initiativeTaskCount(initiativeId: string, workspaceId: string): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(tasks)
    .where(and(eq(tasks.initiativeId, initiativeId), eq(tasks.workspaceId, workspaceId)));
  return n;
}

// done / (all but cancelled), as one statement in the caller's transaction. A no-op for an
// initiative with an external link, no tasks, or one that is completed or cancelled.
export async function recomputeInitiativeProgressFromTasks(
  initiativeId: string,
  workspaceId: string,
  ex: typeof db | Tx = db,
): Promise<void> {
  // Own statement: the wait for a concurrent writer ends before the UPDATE takes its snapshot,
  // so the UPDATE sees that writer's committed task (no lost update).
  await ex
    .select({ id: initiatives.id })
    .from(initiatives)
    .where(and(eq(initiatives.id, initiativeId), eq(initiatives.workspaceId, workspaceId)))
    .for("update");
  await ex
    .update(initiatives)
    .set({
      progressPercentage: sql`coalesce((
        select round(100.0 * count(*) filter (where ${tasks.status} = 'done')
          / nullif(count(*) filter (where ${tasks.status} <> 'cancelled'), 0), 2)
        from ${tasks} where ${tasks.initiativeId} = ${initiatives.id}), 0)`,
    })
    .where(
      and(
        eq(initiatives.id, initiativeId),
        eq(initiatives.workspaceId, workspaceId),
        isNull(initiatives.externalLink),
        sql`${initiatives.status} not in ('completed', 'cancelled')`,
        sql`exists (select 1 from ${tasks} where ${tasks.initiativeId} = ${initiatives.id})`,
      ),
    );
}

async function recomputeAll(tx: Tx, workspaceId: string, ids: (string | null | undefined)[]): Promise<void> {
  // Sorted so two opposite moves lock in the same order and cannot deadlock.
  for (const id of Array.from(new Set(ids)).sort()) if (id) await recomputeInitiativeProgressFromTasks(id, workspaceId, tx);
}

// ---- Tasks ----

export async function createTaskInWorkspace(
  workspaceId: string,
  creatorId: string,
  input: CreateTaskInput,
): Promise<TaskView> {
  const [team] = await db
    .select({ cycleWeeks: teams.cycleWeeks })
    .from(teams)
    .where(and(eq(teams.id, input.teamId), eq(teams.workspaceId, workspaceId)))
    .limit(1);
  if (!team) throw new NotFoundError("Team not found");
  await checkRefs(workspaceId, input.teamId, input);

  const status = input.status ?? "todo";
  const cycleId =
    input.cycleId !== undefined
      ? input.cycleId
      : team.cycleWeeks && IN_CYCLE.includes(status)
        ? await currentCycleId(input.teamId, workspaceId)
        : null;

  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        if (input.assigneeId && (await keepAssignableInTx(tx, [input.assigneeId])).length === 0) {
          throw new NotFoundError("Assignee not found");
        }
        // The row lock on the team serializes creates; the key is read after the lock (D5).
        const [counter] = await tx
          .update(teams)
          .set({ nextTaskNumber: sql`${teams.nextTaskNumber} + 1` })
          .where(and(eq(teams.id, input.teamId), eq(teams.workspaceId, workspaceId)))
          .returning({ number: sql<number>`${teams.nextTaskNumber} - 1`, taskKey: teams.taskKey, name: teams.name });
        if (!counter) throw new NotFoundError("Team not found");

        if (!counter.taskKey) {
          const taken = await tx
            .select({ taskKey: teams.taskKey })
            .from(teams)
            .where(and(eq(teams.workspaceId, workspaceId), ne(teams.id, input.teamId)));
          const key = suggestTaskKey(counter.name, new Set(taken.flatMap((t) => (t.taskKey ? [t.taskKey] : []))));
          if (!key) throw new ConflictError("Pick a task key for this team in team settings");
          await tx.update(teams).set({ taskKey: key }).where(eq(teams.id, input.teamId));
        }

        const [row] = await tx
          .insert(tasks)
          .values({
            workspaceId,
            teamId: input.teamId,
            number: counter.number,
            title: input.title,
            description: input.description,
            status,
            priority: input.priority,
            assigneeId: input.assigneeId,
            creatorId,
            initiativeId: input.initiativeId,
            cycleId,
            completedAt: status === "done" ? new Date() : null,
            dueDate: input.dueDate,
          })
          .returning({ id: tasks.id });
        await recomputeAll(tx, workspaceId, [input.initiativeId]);
        return viewById(tx, row.id);
      });
    } catch (err) {
      if (attempt < KEY_RETRIES && isTaskKeyClash(err)) continue;
      throw err;
    }
  }
}

export async function listTasksInWorkspace(
  workspaceId: string,
  f: {
    teamId?: string;
    status?: TaskStatus[];
    assigneeId?: string;
    cycle?: "current" | "previous" | "none" | string;
    initiativeId?: string | "none";
    completedSince?: string;
    limit: number;
    offset: number;
  },
): Promise<{ items: TaskView[]; total: number }> {
  const tz = f.cycle === "current" || f.cycle === "previous" || f.completedSince ? await workspaceTimeZone(workspaceId) : "UTC";
  const where: SQL[] = [eq(tasks.workspaceId, workspaceId)];
  if (f.teamId) where.push(eq(tasks.teamId, f.teamId));
  if (f.status?.length) where.push(inArray(tasks.status, f.status));
  if (f.assigneeId) where.push(eq(tasks.assigneeId, f.assigneeId));
  if (f.initiativeId) {
    where.push(f.initiativeId === "none" ? isNull(tasks.initiativeId) : eq(tasks.initiativeId, f.initiativeId));
  }
  if (f.cycle === "none") where.push(isNull(tasks.cycleId));
  else if (f.cycle === "current") {
    const today = workspaceToday(new Date(), tz);
    const current = db
      .select({ id: cycles.id })
      .from(cycles)
      .where(and(eq(cycles.workspaceId, workspaceId), lte(cycles.startsOn, today), gte(cycles.endsOn, today)));
    where.push(inArray(tasks.cycleId, current));
  } else if (f.cycle === "previous") {
    // Per team with cycles on, the cycle that ended most recently before today.
    const today = workspaceToday(new Date(), tz);
    const previous = db
      .selectDistinctOn([cycles.teamId], { id: cycles.id })
      .from(cycles)
      .innerJoin(teams, and(eq(teams.id, cycles.teamId), isNotNull(teams.cycleWeeks)))
      .where(and(eq(cycles.workspaceId, workspaceId), lt(cycles.endsOn, today)))
      .orderBy(cycles.teamId, desc(cycles.endsOn), desc(cycles.number));
    where.push(inArray(tasks.cycleId, previous));
  } else if (f.cycle) where.push(eq(tasks.cycleId, f.cycle));
  // Midnight of that date in the workspace time zone.
  if (f.completedSince) where.push(gte(tasks.completedAt, sql`(${f.completedSince}::date)::timestamp at time zone ${tz}`));

  const cond = and(...where);
  const [{ total }] = await db.select({ total: count() }).from(tasks).where(cond);
  const items =
    f.limit === 0
      ? []
      : (
          await selectViews(db, cond)
            .orderBy(asc(tasks.priority), asc(tasks.number), asc(tasks.id))
            .limit(f.limit)
            .offset(f.offset)
        ).map(toView);
  return { items, total };
}

export async function getTaskByKeyInWorkspace(workspaceId: string, key: string): Promise<TaskView | undefined> {
  const parsed = parseTaskKey(key);
  if (!parsed) return undefined;
  const [row] = await selectViews(
    db,
    and(
      eq(tasks.workspaceId, workspaceId),
      eq(teams.workspaceId, workspaceId),
      eq(teams.taskKey, parsed.teamKey),
      eq(tasks.number, parsed.number),
    ),
  ).limit(1);
  return row ? toView(row) : undefined;
}

export async function getTaskInWorkspace(id: string, workspaceId: string): Promise<Task | undefined> {
  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)))
    .limit(1);
  return row;
}

export async function updateTaskInWorkspace(
  id: string,
  workspaceId: string,
  patch: UpdateTaskPatch,
  asAgent?: AgentWrite<{ before: Task; after: TaskView }>,
): Promise<{ before: Task; after: TaskView } | undefined> {
  return db.transaction(async (tx) => {
    if (asAgent) await lockAgentForWrite(tx, workspaceId, asAgent.userId);
    const [before] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)))
      .for("update")
      .limit(1);
    // Under the row lock, so a reassignment cannot race it.
    if (!before || (asAgent && before.assigneeId !== asAgent.userId)) return undefined;
    await checkRefs(workspaceId, before.teamId, patch, before.assigneeId);
    if (patch.assigneeId && patch.assigneeId !== before.assigneeId && (await keepAssignableInTx(tx, [patch.assigneeId])).length === 0) {
      throw new NotFoundError("Assignee not found");
    }

    const set: Partial<typeof tasks.$inferInsert> = { ...patch, updatedAt: new Date() };
    if (patch.status && patch.status !== before.status) {
      if (patch.status === "done") set.completedAt = new Date();
      else if (before.status === "done") set.completedAt = null;
      // D11: leaving Backlog joins the current cycle unless the person picked one.
      if (before.status === "backlog" && IN_CYCLE.includes(patch.status) && !before.cycleId && patch.cycleId === undefined) {
        const [team] = await tx.select({ cycleWeeks: teams.cycleWeeks }).from(teams).where(eq(teams.id, before.teamId)).limit(1);
        if (team?.cycleWeeks) set.cycleId = await currentCycleId(before.teamId, workspaceId);
      }
    }
    await tx.update(tasks).set(set).where(eq(tasks.id, id));
    if (patch.status !== undefined || patch.initiativeId !== undefined) {
      await recomputeAll(tx, workspaceId, [before.initiativeId, patch.initiativeId ?? before.initiativeId]);
    }
    const result = { before, after: await viewById(tx, id) };
    if (asAgent) await asAgent.audit(tx, result);
    return result;
  });
}

export async function deleteTaskInWorkspace(id: string, workspaceId: string): Promise<Task | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .delete(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)))
      .returning();
    if (row) await recomputeAll(tx, workspaceId, [row.initiativeId]);
    return row;
  });
}

// ---- Comments ----

export async function listTaskCommentsInWorkspace(
  taskId: string,
  workspaceId: string,
  limit: number,
  offset: number,
): Promise<{ items: TaskComment[]; total: number }> {
  const cond = and(eq(taskComments.taskId, taskId), eq(taskComments.workspaceId, workspaceId));
  const [{ total }] = await db.select({ total: count() }).from(taskComments).where(cond);
  const items =
    limit === 0
      ? []
      : await db
          .select()
          .from(taskComments)
          .where(cond)
          .orderBy(asc(taskComments.createdAt), asc(taskComments.id))
          .limit(limit)
          .offset(offset);
  return { items, total };
}

export async function addTaskCommentInWorkspace(
  taskId: string,
  workspaceId: string,
  authorId: string,
  body: string,
  asAgent?: AgentWrite<TaskComment>,
): Promise<TaskComment> {
  return db.transaction(async (tx) => {
    if (asAgent) await lockAgentForWrite(tx, workspaceId, asAgent.userId);
    const [task] = await tx
      .select({ assigneeId: tasks.assigneeId })
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
      // Share is enough: it blocks a reassignment, not other comments on the same task.
      .for("share")
      .limit(1);
    if (!task || (asAgent && task.assigneeId !== asAgent.userId)) throw new NotFoundError("Task not found");
    const [row] = await tx.insert(taskComments).values({ workspaceId, taskId, authorId, body }).returning();
    if (asAgent) await asAgent.audit(tx, row);
    return row;
  });
}

export async function deleteTaskCommentInWorkspace(commentId: string, workspaceId: string): Promise<TaskComment | undefined> {
  const [row] = await db
    .delete(taskComments)
    .where(and(eq(taskComments.id, commentId), eq(taskComments.workspaceId, workspaceId)))
    .returning();
  return row;
}

export async function getTaskCommentInWorkspace(commentId: string, workspaceId: string): Promise<TaskComment | undefined> {
  const [row] = await db
    .select()
    .from(taskComments)
    .where(and(eq(taskComments.id, commentId), eq(taskComments.workspaceId, workspaceId)))
    .limit(1);
  return row;
}
