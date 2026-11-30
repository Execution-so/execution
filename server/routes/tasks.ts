import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq, count } from "drizzle-orm";
import { db } from "../db";
import { cycles, githubPullRequests } from "@shared/schema";
import { TASK_STATUSES, createTaskSchema, isoDate, updateTaskSchema, type CycleView } from "@shared/tasks";
import { requireAuth, requireWorkspace } from "../middleware/auth";
import { createAuditLog } from "../storage";
import { hasWorkspaceRole } from "../lib/teams/workspace-role";
import { canAssignToTeam } from "../lib/teams/team-access";
import { currentCycleId, cycleStats } from "../lib/tasks/cycles";
import {
  ConflictError,
  NotFoundError,
  addTaskCommentInWorkspace,
  createTaskInWorkspace,
  deleteTaskCommentInWorkspace,
  deleteTaskInWorkspace,
  getTaskByKeyInWorkspace,
  getTaskCommentInWorkspace,
  listTaskCommentsInWorkspace,
  listTasksInWorkspace,
  updateTaskInWorkspace,
} from "../lib/tasks/storage";

// Mounted at /api/workspaces/:workspaceId; guards sit on the two path families so the
// other routers under that prefix are untouched.
const router = Router({ mergeParams: true });
router.use(["/tasks", "/cycles"], requireAuth, requireWorkspace);

const paging = {
  limit: z.coerce.number().int().min(0).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
};
const listQuery = z.object({
  teamId: z.string().min(1).optional(),
  // An empty list is a 400, never an unfiltered read.
  status: z
    .string()
    .transform((v) => v.split(","))
    .pipe(z.array(z.enum(TASK_STATUSES)).min(1))
    .optional(),
  assigneeId: z.string().min(1).optional(),
  cycle: z.string().min(1).optional(),
  initiativeId: z.string().min(1).optional(),
  completedSince: isoDate.optional(),
  ...paging,
});
const pagingQuery = z.object(paging);
const commentBody = z.object({ body: z.string().min(1).max(10000) });

const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const fail = (res: Response, status: number, error: string) => res.status(status).json({ success: false, error });

function handle(fn: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof NotFoundError) return fail(res, 404, err.message);
      if (err instanceof ConflictError) return fail(res, 409, err.message);
      // A task deleted between the check and a comment insert.
      if ((((err as any)?.cause ?? err) as { code?: string })?.code === "23503") return fail(res, 404, "Task not found");
      console.error("tasks route error:", err);
      fail(res, 500, "Internal server error");
    }
  };
}

// Parses req.query / req.body; on failure answers 400 and returns undefined.
function parse<T extends z.ZodTypeAny>(schema: T, input: unknown, res: Response): z.infer<T> | undefined {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  fail(res, 400, r.error.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; "));
}

const canEdit = (req: Request) => hasWorkspaceRole(req.workspaceRole!, "editor");
const isAdmin = (req: Request) => hasWorkspaceRole(req.workspaceRole!, "admin");

async function taskOr404(req: Request) {
  const task = await getTaskByKeyInWorkspace(req.workspaceId!, String(req.params.key));
  if (!task) throw new NotFoundError("Task not found");
  return task;
}

// ---- Tasks ----

router.get("/tasks", handle(async (req, res) => {
  const q = parse(listQuery, req.query, res);
  if (q) ok(res, await listTasksInWorkspace(req.workspaceId!, q));
}));

router.post("/tasks", handle(async (req, res) => {
  if (!canEdit(req)) return fail(res, 403, "Editor access required");
  const body = parse(createTaskSchema, req.body, res);
  if (!body) return;
  // Same rule as initiatives and Pace create_task: an editor files work only in their own teams.
  if (!(await canAssignToTeam(req.user!.id, req.workspaceId!, req.workspaceRole!, body.teamId))) {
    return fail(res, 403, "You can create tasks only in your own teams");
  }
  const task = await createTaskInWorkspace(req.workspaceId!, req.user!.id, body);
  await createAuditLog({
    workspaceId: req.workspaceId!,
    userId: req.user!.id,
    action: "task.created",
    entityType: "task",
    entityId: task.id,
    metadata: { key: task.key },
  });
  ok(res, task, 201);
}));

router.get("/tasks/:key", handle(async (req, res) => ok(res, await taskOr404(req))));

router.patch("/tasks/:key", handle(async (req, res) => {
  if (!canEdit(req)) return fail(res, 403, "Editor access required");
  const patch = parse(updateTaskSchema, req.body, res);
  if (!patch) return;
  const task = await taskOr404(req);
  // Same team rule as creating: an editor changes work only in their own teams.
  if (!(await canAssignToTeam(req.user!.id, req.workspaceId!, req.workspaceRole!, task.teamId))) {
    return fail(res, 403, "You can change tasks only in your own teams");
  }
  const result = await updateTaskInWorkspace(task.id, req.workspaceId!, patch);
  if (!result) throw new NotFoundError("Task not found");
  if (result.before.status !== result.after.status) {
    await createAuditLog({
      workspaceId: req.workspaceId!,
      userId: req.user!.id,
      action: "task.status_changed",
      entityType: "task",
      entityId: task.id,
      metadata: { from: result.before.status, to: result.after.status },
    });
  }
  ok(res, result.after);
}));

router.delete("/tasks/:key", handle(async (req, res) => {
  const task = await taskOr404(req);
  if (!canEdit(req)) return fail(res, 403, "Editor access required");
  if (task.creatorId !== req.user!.id && !isAdmin(req)) return fail(res, 403, "Only the creator or an admin can delete a task");
  if (!(await deleteTaskInWorkspace(task.id, req.workspaceId!))) throw new NotFoundError("Task not found");
  await createAuditLog({
    workspaceId: req.workspaceId!,
    userId: req.user!.id,
    action: "task.deleted",
    entityType: "task",
    entityId: task.id,
    metadata: { key: task.key },
  });
  ok(res, { id: task.id });
}));

// ---- Comments ----

router.get("/tasks/:key/comments", handle(async (req, res) => {
  const q = parse(pagingQuery, req.query, res);
  if (!q) return;
  const task = await taskOr404(req);
  ok(res, await listTaskCommentsInWorkspace(task.id, req.workspaceId!, q.limit, q.offset));
}));

router.post("/tasks/:key/comments", handle(async (req, res) => {
  if (!canEdit(req)) return fail(res, 403, "Editor access required");
  const body = parse(commentBody, req.body, res);
  if (!body) return;
  const task = await taskOr404(req);
  ok(res, await addTaskCommentInWorkspace(task.id, req.workspaceId!, req.user!.id, body.body), 201);
}));

router.delete("/tasks/:key/comments/:commentId", handle(async (req, res) => {
  const task = await taskOr404(req);
  const comment = await getTaskCommentInWorkspace(String(req.params.commentId), req.workspaceId!);
  if (!comment || comment.taskId !== task.id) throw new NotFoundError("Comment not found");
  if (!canEdit(req)) return fail(res, 403, "Editor access required");
  if (comment.authorId !== req.user!.id && !isAdmin(req)) return fail(res, 403, "Only the author or an admin can delete a comment");
  await deleteTaskCommentInWorkspace(comment.id, req.workspaceId!);
  ok(res, { id: comment.id });
}));

router.get("/tasks/:key/pull-requests", handle(async (req, res) => {
  const q = parse(pagingQuery, req.query, res);
  if (!q) return;
  const task = await taskOr404(req);
  const cond = and(eq(githubPullRequests.taskId, task.id), eq(githubPullRequests.workspaceId, req.workspaceId!));
  const [{ total }] = await db.select({ total: count() }).from(githubPullRequests).where(cond);
  const items =
    q.limit === 0
      ? []
      : await db.select().from(githubPullRequests).where(cond).orderBy(desc(githubPullRequests.openedAt)).limit(q.limit).offset(q.offset);
  ok(res, { items, total });
}));

// ---- Cycles ----

const withStats = async (rows: (typeof cycles.$inferSelect)[], workspaceId: string): Promise<CycleView[]> =>
  Promise.all(rows.map(async (c) => ({ ...c, stats: await cycleStats(c.id, workspaceId) })));

router.get("/cycles", handle(async (req, res) => {
  const q = parse(pagingQuery.extend({ teamId: z.string().min(1).optional() }), req.query, res);
  if (!q) return;
  const cond = and(eq(cycles.workspaceId, req.workspaceId!), q.teamId ? eq(cycles.teamId, q.teamId) : undefined);
  const [{ total }] = await db.select({ total: count() }).from(cycles).where(cond);
  const rows =
    q.limit === 0 ? [] : await db.select().from(cycles).where(cond).orderBy(desc(cycles.number)).limit(q.limit).offset(q.offset);
  ok(res, { items: await withStats(rows, req.workspaceId!), total });
}));

router.get("/cycles/current", handle(async (req, res) => {
  const q = parse(z.object({ teamId: z.string().min(1) }), req.query, res);
  if (!q) return;
  const id = await currentCycleId(q.teamId, req.workspaceId!);
  if (!id) return ok(res, null);
  const [row] = await db.select().from(cycles).where(and(eq(cycles.id, id), eq(cycles.workspaceId, req.workspaceId!))).limit(1);
  ok(res, (await withStats([row], req.workspaceId!))[0]);
}));

export default router;
