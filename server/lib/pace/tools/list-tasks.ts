import { TASK_STATUSES } from "@shared/tasks";
import type { PaceTool } from "./types";
import {
  performListTasks,
  type PerformListTasksInput,
  type PerformListTasksOutput,
} from "../handlers/list-tasks-handler";

export const listTasksTool: PaceTool<PerformListTasksInput, PerformListTasksOutput> = {
  name: "list_tasks",
  description:
    "List tasks in the built-in tracker, up to 50, with the total that match. Filter by team, status, assignee, " +
    "cycle ('current', 'previous' (each team's last finished cycle), 'none' or a cycle id) or initiative ('none' for tasks linked to no initiative). " +
    "Use it for questions about what is open, who has what, or what a cycle holds.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      teamId: { type: "string", description: "Optional team UUID." },
      status: { type: "array", items: { type: "string", enum: [...TASK_STATUSES] }, description: "Optional statuses." },
      assigneeId: { type: "string", description: "Optional user UUID." },
      cycle: { type: "string", description: "'current', 'previous' (each team's last finished cycle), 'none' or a cycle UUID." },
      initiativeId: { type: "string", description: "Initiative UUID, or 'none'." },
      limit: { type: "number", description: "Max rows, at most 50." },
    },
  },
  handler: performListTasks,
};
