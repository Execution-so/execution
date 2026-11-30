import { format } from "date-fns";
import { parseDateOnly } from "@/lib/date-only";
import { roadmapCopy } from "@/lib/copy/roadmap";

const copy = roadmapCopy.panel;

/** The create rules, used in view mode too (DS5). Each returns the message to show, or null. */
export const titleError = (v: string) => (v.trim().length < 2 ? copy.titleTooShort : null);

export function datesError(start: string, end: string): { field: "start" | "end"; message: string } | null {
  if (!start) return { field: "start", message: copy.startRequired };
  if (!end) return { field: "end", message: copy.endRequired };
  if (end < start) return { field: "end", message: copy.endBeforeStart };
  return null;
}

export const progressError = (v: string) => (/^\d{1,3}$/.test(v.trim()) && Number(v) <= 100 ? null : copy.progressInvalid);

/** "2026-07-01" or a timestamp -> "2026-07-01"; null -> "". */
export const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : "");

/** "2026-07-01" -> "Jul 1, 2026" on the viewer's calendar. */
export const fullDate = (v: string | null | undefined) => (v ? format(parseDateOnly(day(v)), "MMM d, yyyy") : "");
