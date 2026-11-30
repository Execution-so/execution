// Pure column and drop rules for the Kanban and Now, Next, Later board views.
// Dates are YYYY-MM-DD strings; all calendar math goes through Date.UTC.

export type InitiativeStatus = "not_started" | "in_progress" | "blocked" | "completed" | "cancelled";
export type NnlColumn = "now" | "next" | "later" | "done";
type ViewType = "kanban" | "now_next_later";

const STATUS_ORDER: InitiativeStatus[] = ["not_started", "in_progress", "blocked", "completed", "cancelled"];
const DEFAULT_KANBAN: InitiativeStatus[] = ["not_started", "in_progress", "blocked", "completed"];
const DEFAULT_NNL: InitiativeStatus[] = ["not_started", "in_progress", "blocked"];
const NEXT_WINDOW_DAYS = 90;

const pad = (n: number) => String(n).padStart(2, "0");
const utcMs = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};
const finished = (status: string) => status === "completed" || status === "cancelled";

export function todayLocal(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(utcMs(date) + days * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((utcMs(b) - utcMs(a)) / 86_400_000);
}

export function kanbanColumns(statuses: InitiativeStatus[] | undefined): InitiativeStatus[] {
  return statuses ? STATUS_ORDER.filter((s) => statuses.includes(s)) : DEFAULT_KANBAN;
}

export function nnlColumns(statuses: InitiativeStatus[] | undefined): NnlColumn[] {
  const cols: NnlColumn[] = ["now", "next", "later"];
  if (statuses && (statuses.includes("completed") || statuses.includes("cancelled"))) cols.push("done");
  return cols;
}

export function effectiveStatuses(viewType: ViewType, statuses: InitiativeStatus[] | undefined): InitiativeStatus[] {
  return statuses ?? (viewType === "kanban" ? DEFAULT_KANBAN : DEFAULT_NNL);
}

export function nnlColumnOf(i: { status: string; startDate: string }, today: string): NnlColumn {
  if (finished(i.status)) return "done";
  if (i.startDate <= today) return "now";
  return i.startDate <= addDays(today, NEXT_WINDOW_DAYS) ? "next" : "later";
}

export function isOverdue(i: { status: string; endDate: string }, today: string): boolean {
  return !finished(i.status) && i.endDate < today;
}

export function nnlDropDates(
  i: { startDate: string; endDate: string },
  from: NnlColumn,
  to: "now" | "next" | "later",
  today: string,
): { startDate: string; endDate: string } {
  let startDate: string;
  if (to === "now") startDate = today;
  else if (to === "later") startDate = addDays(today, NEXT_WINDOW_DAYS + 1);
  else startDate = from === "later" ? addDays(today, NEXT_WINDOW_DAYS) : addDays(today, 1);
  return { startDate, endDate: addDays(startDate, daysBetween(i.startDate, i.endDate)) };
}

/** Whether the board shows this card: its status passes the filter and its column is on the board. */
export function boardShows(
  viewType: ViewType,
  i: { status: string; startDate: string },
  statuses: InitiativeStatus[] | undefined,
  today: string,
): boolean {
  if (statuses && !statuses.includes(i.status as InitiativeStatus)) return false;
  const visible: string[] = viewType === "kanban" ? kanbanColumns(statuses) : nnlColumns(statuses);
  return visible.includes(viewType === "kanban" ? i.status : nnlColumnOf(i, today));
}

export function boardCardCount(
  viewType: ViewType,
  initiatives: { status: string; startDate: string }[],
  statuses: InitiativeStatus[] | undefined,
  today: string,
): number {
  return initiatives.filter((i) => boardShows(viewType, i, statuses, today)).length;
}

type Orderable = { title: string; startDate: string; endDate: string };

export function cardOrder(column: InitiativeStatus | NnlColumn): (a: Orderable, b: Orderable) => number {
  const byTitle = (a: Orderable, b: Orderable) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  const key = (x: Orderable) => (column === "now" || column === "next" || column === "later" ? x.startDate : x.endDate);
  const newestFirst = column === "completed" || column === "cancelled" || column === "done";
  return (a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return (ka < kb ? -1 : 1) * (newestFirst ? -1 : 1);
    return byTitle(a, b);
  };
}
