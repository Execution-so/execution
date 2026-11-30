import { TASK_PRIORITIES, TASK_STATUSES } from "@shared/tasks";
import type { PaceTool } from "./types";
import {
  performCreateTask,
  type PerformCreateTaskInput,
  type PerformCreateTaskOutput,
} from "../handlers/create-task-handler";

export const createTaskTool: PaceTool<PerformCreateTaskInput, PerformCreateTaskOutput> = {
  name: "create_task",
  description:
    "Create a task in the built-in tracker. Show the user the draft (title, team, priority, assignee, " +
    "initiative) and call this only after the user confirms in the conversation. Pull initiativeId from the " +
    "INTERNAL INITIATIVE ID MAP; do not invent ids. If the user belongs to multiple teams and no team was " +
    "specified, the call fails; ask which team.",
  parallelSafe: false, // writes
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Short task title." },
      teamId: { type: "string", description: "Optional team UUID. Defaults to the user's primary team." },
      description: { type: "string", description: "Optional context." },
      status: { type: "string", enum: [...TASK_STATUSES], description: "Defaults to 'todo'." },
      priority: { type: "string", enum: [...TASK_PRIORITIES], description: "Defaults to 'none'." },
      assigneeId: { type: "string", description: "Optional user UUID of a workspace member." },
      initiativeId: { type: "string", description: "Optional initiative UUID." },
      dueDate: { type: "string", description: "Optional ISO YYYY-MM-DD." },
    },
    required: ["title"],
  },
  handler: performCreateTask,
};
