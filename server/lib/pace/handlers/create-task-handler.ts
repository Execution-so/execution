import { createTaskSchema, type TaskPriority, type TaskStatus } from "@shared/tasks";
import { createAuditLog } from "../../../storage";
import { createTaskInWorkspace } from "../../tasks/storage";
import {
  canAssignToTeam,
  resolveDefaultTeamId,
  TeamAccessError,
  type WorkspaceRole,
} from "../../teams/team-access";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";
import type { ToolContext } from "../tools/types";

export interface PerformCreateTaskInput {
  title: string;
  teamId?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string;
  initiativeId?: string;
  dueDate?: string;
}

export interface PerformCreateTaskOutput {
  taskId: string;
  key: string;
  teamId: string;
  summary: string;
}

/** Same rules as POST /tasks: an editor or above, and every reference inside the caller's workspace. */
export async function performCreateTask(
  input: PerformCreateTaskInput,
  ctx: ToolContext,
): Promise<PerformCreateTaskOutput> {
  if (!hasWorkspaceRole(ctx.userRole, "editor")) throw new Error(VIEW_ONLY_REFUSAL);

  const role = ctx.userRole as WorkspaceRole;
  let teamId: string;
  try {
    if (input.teamId) {
      if (!(await canAssignToTeam(ctx.userId, ctx.workspaceId, role, input.teamId))) {
        throw new Error(
          `Cannot assign task to team ${input.teamId}, either it doesn't exist or you don't have permission.`,
        );
      }
      teamId = input.teamId;
    } else {
      teamId = await resolveDefaultTeamId(ctx.userId, ctx.workspaceId, role);
    }
  } catch (err) {
    if (err instanceof TeamAccessError && err.code === "TEAM_REQUIRED") {
      throw new Error(
        "I can't create this task because you're a member of multiple teams. Please tell me which team this should go under.",
      );
    }
    throw err;
  }

  const body = createTaskSchema.parse({ ...input, teamId });
  const task = await createTaskInWorkspace(ctx.workspaceId, ctx.userId, body);
  await createAuditLog({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    action: "task.created",
    entityType: "task",
    entityId: task.id,
    metadata: { key: task.key, source: "pace" },
  });
  return { taskId: task.id, key: task.key, teamId, summary: `Created ${task.key} "${task.title}".` };
}
