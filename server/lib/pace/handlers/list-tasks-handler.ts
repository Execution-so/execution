import { eq, inArray, and } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../../db";
import { workspaceMembers, users } from "@shared/schema";
import { parseTaskKey, TASK_STATUSES, type TaskStatus } from "@shared/tasks";
import { getTaskByKeyInWorkspace, listTasksInWorkspace } from "../../tasks/storage";
import type { ToolContext } from "../tools/types";

const MAX_TASKS = 50;

// The model writes this input, so it is checked like a request body.
const inputSchema = z.object({
  key: z.string().trim().refine(value => {
    const parsed = parseTaskKey(value);
    return parsed !== null && parsed.number <= 2_147_483_647;
  }).optional(),
  teamId: z.string().min(1).optional(),
  status: z.array(z.enum(TASK_STATUSES)).optional(),
  assigneeId: z.string().min(1).optional(),
  cycle: z.string().min(1).optional(),
  initiativeId: z.string().min(1).optional(),
  limit: z.number().int().optional(),
});

export interface PerformListTasksInput {
  key?: string;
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
    /** An outside agent member (Claude Code and the like), or one that was removed. Its own field: a person picks their own name. */
    assigneeKind: "person" | "agent" | "removed agent" | null;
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
  // Look up a named task directly, even when it falls outside the first 50.
  if (input.key && (input.teamId || input.status?.length || input.assigneeId || input.cycle || input.initiativeId)) {
    throw new Error("Use the exact task key alone, without other filters.");
  }
  const match = input.key ? await getTaskByKeyInWorkspace(ctx.workspaceId, input.key) : undefined;
  const { items, total } = input.key
    ? { items: match ? [match] : [], total: match ? 1 : 0 }
    : await listTasksInWorkspace(ctx.workspaceId, {
      ...input,
      status: input.status?.length ? input.status : undefined,
      limit: Math.min(Math.max(input.limit ?? MAX_TASKS, 1), MAX_TASKS),
      offset: 0,
    });
  const ids = Array.from(new Set(items.map((t) => t.assigneeId).filter((id): id is string => !!id)));
  const names = new Map<string, { name: string; kind: "person" | "agent" | "removed agent" }>();
  if (ids.length) {
    const rows = await db
      .select({ id: users.id, name: users.fullName, kind: users.kind, status: users.status })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, ctx.workspaceId), inArray(users.id, ids)));
    for (const r of rows) names.set(r.id, { name: r.name, kind: r.kind !== "agent" ? "person" : r.status === "active" ? "agent" : "removed agent" });
  }
  return {
    tasks: items.map((t) => ({
      key: t.key,
      title: t.title,
      status: t.status,
      priority: t.priority,
      assignee: t.assigneeId ? (names.get(t.assigneeId)?.name ?? null) : null,
      assigneeKind: t.assigneeId ? (names.get(t.assigneeId)?.kind ?? null) : null,
      initiative: t.initiativeTitle,
    })),
    total,
  };
}
