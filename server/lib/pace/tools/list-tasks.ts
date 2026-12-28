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
    "For a bare issue key like ENG-1 check this tracker by key before assuming Linear or Jira. " +
    "Use it for questions about what is open, who has what, or what a cycle holds. " +
    "assigneeKind 'agent' means the assignee is an outside agent member such as Claude Code, not a person.",
  parallelSafe: true,
  inputSchema: {
    type: "object",
    properties: {
      key: { type: "string", description: "Exact built-in task key such as ENG-1. Use alone without other filters." },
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
