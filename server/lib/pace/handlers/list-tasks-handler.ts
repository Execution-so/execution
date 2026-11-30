import { eq, inArray, and } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../../db";
import { workspaceMembers, users } from "@shared/schema";
import { TASK_STATUSES, type TaskStatus } from "@shared/tasks";
import { listTasksInWorkspace } from "../../tasks/storage";
import type { ToolContext } from "../tools/types";

const MAX_TASKS = 50;

// The model writes this input, so it is checked like a request body.
const inputSchema = z.object({
  teamId: z.string().min(1).optional(),
  status: z.array(z.enum(TASK_STATUSES)).optional(),
  assigneeId: z.string().min(1).optional(),
  cycle: z.string().min(1).optional(),
  initiativeId: z.string().min(1).optional(),
  limit: z.number().int().optional(),
});

export interface PerformListTasksInput {
  teamId?: string;
  status?: TaskStatus[];
  assigneeId?: string;
  cycle?: string;
  initiativeId?: string;
  limit?: number;
}

export interface PerformListTasksOutput {
  tasks: Array<{
    key: string;
    title: string;
    status: string;
    priority: string;
    assignee: string | null;
    initiative: string | null;
  }>;
  total: number;
}

export async function performListTasks(
  input: PerformListTasksInput,
  ctx: ToolContext,
): Promise<PerformListTasksOutput> {
  const parsed = inputSchema.safeParse(input);
  // A throw reaches the model as an is_error tool result, so it can correct the call.
  if (!parsed.success) throw new Error(`Invalid list_tasks input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  input = parsed.data;
  const { items, total } = await listTasksInWorkspace(ctx.workspaceId, {
    ...input,
    status: input.status?.length ? input.status : undefined,
    limit: Math.min(Math.max(input.limit ?? MAX_TASKS, 1), MAX_TASKS),
    offset: 0,
  });
  const ids = Array.from(new Set(items.map((t) => t.assigneeId).filter((id): id is string => !!id)));
  const names = new Map<string, string>();
  if (ids.length) {
    const rows = await db
      .select({ id: users.id, name: users.fullName })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, ctx.workspaceId), inArray(users.id, ids)));
    for (const r of rows) names.set(r.id, r.name);
  }
  return {
    tasks: items.map((t) => ({
      key: t.key,
      title: t.title,
      status: t.status,
      priority: t.priority,
      assignee: t.assigneeId ? (names.get(t.assigneeId) ?? null) : null,
      initiative: t.initiativeTitle,
    })),
    total,
  };
}
