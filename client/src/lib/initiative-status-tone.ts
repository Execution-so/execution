import type { PillTone } from "@/components/shared/Atoms";

export type InitiativeStatusEnum =
  | "not_started"
  | "in_progress"
  | "blocked"
  | "completed"
  | "cancelled";

const TONE: Record<InitiativeStatusEnum, PillTone> = {
  not_started: "neutral",
  in_progress: "violet",
  blocked: "red",
  completed: "green",
  cancelled: "neutral",
};

const LABEL: Record<InitiativeStatusEnum, string> = {
  not_started: "Planned",
  in_progress: "Active",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function initiativeStatusTone(status: InitiativeStatusEnum): PillTone {
  return TONE[status] ?? "neutral";
}

export function initiativeStatusLabel(status: InitiativeStatusEnum): string {
  return LABEL[status] ?? status;
}
