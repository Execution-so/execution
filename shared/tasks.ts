import { z } from "zod";
import { taskStatusEnum, taskPriorityEnum } from "./schema";
import type { Task, Cycle } from "./schema";

export const TASK_STATUSES = taskStatusEnum.enumValues;
export const TASK_PRIORITIES = taskPriorityEnum.enumValues;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_KEY_RE = /^[A-Z]{1,5}$/;

export function formatTaskKey(teamKey: string, number: number): string {
  return `${teamKey}-${number}`;
}

export function parseTaskKey(key: string): { teamKey: string; number: number } | null {
  const m = /^([A-Za-z]{1,5})-([1-9][0-9]*)$/.exec(key);
  return m ? { teamKey: m[1].toUpperCase(), number: Number(m[2]) } : null;
}

export function suggestTaskKey(teamName: string, taken: Set<string>): string | null {
  const words = teamName
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, ""))
    .filter(Boolean);
  const base = (
    words.length >= 2 ? words.map((w) => w[0]).join("") : (words[0] ?? "")
  )
    .toUpperCase()
    .slice(0, 5);
  const key = base || "T";
  if (!taken.has(key)) return key;
  const stem = key.slice(0, -1);
  for (let i = 0; i < 26; i++) {
    const candidate = stem + String.fromCharCode(65 + i);
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

/** A real calendar day as YYYY-MM-DD; 2026-13-45 matches the shape but is no date. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "Not a real date");

const dueDate = isoDate.nullable();

const taskFields = {
  title: z.string().min(1).max(255),
  description: z.string().max(20000),
  status: z.enum(taskStatusEnum.enumValues),
  priority: z.enum(taskPriorityEnum.enumValues),
  assigneeId: z.string().nullable(),
  initiativeId: z.string().nullable(),
  cycleId: z.string().nullable(),
  dueDate,
};

export const createTaskSchema = z.object({
  teamId: z.string().min(1),
  title: taskFields.title,
  description: taskFields.description.optional(),
  status: taskFields.status.optional(),
  priority: taskFields.priority.optional(),
  assigneeId: taskFields.assigneeId.optional(),
  initiativeId: taskFields.initiativeId.optional(),
  cycleId: taskFields.cycleId.optional(),
  dueDate: taskFields.dueDate.optional(),
});

export const updateTaskSchema = z
  .object({
    title: taskFields.title,
    description: taskFields.description.nullable(),
    status: taskFields.status,
    priority: taskFields.priority,
    assigneeId: taskFields.assigneeId,
    initiativeId: taskFields.initiativeId,
    cycleId: taskFields.cycleId,
    dueDate: taskFields.dueDate,
  })
  .partial()
  .strict();

export type TaskView = Task & { key: string; initiativeTitle: string | null };
export type CycleView = Cycle & {
  stats: { total: number; done: number; cancelled: number; unlinked: number };
};
