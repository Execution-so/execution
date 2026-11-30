import type { RoadmapSwimLane } from "@/hooks/use-api";
import type { RoadmapView } from "@/components/roadmap/RoadmapHeader";
import { addDays, addMonths, differenceInCalendarDays } from "date-fns";
import { parseDateOnly, toDateOnly } from "@/lib/date-only";

// --- Constants -----------------------------------------------------------

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

// 320px left column on desktop (B2 §3.1: bumped 20px from prior 300px),
// 200px sticky on mobile (<768px).
export const LEFT_WIDTH_DESKTOP = 320;
export const LEFT_WIDTH_MOBILE = 200;

/** Every row header and initiative row is exactly this tall; arrow ends are computed from it. */
export const KR_LANE_HEADER_HEIGHT = 60;
export const INITIATIVE_ROW_HEIGHT = 60;

export const WEEK_COL_WIDTH = 64;
export const MONTH_COL_WIDTH = 150;
export const QUARTER_COL_WIDTH = 200;
export const YEAR_COL_WIDTH = 240;

// --- Interfaces ----------------------------------------------------------

export interface TimelineRange {
  start: Date;
  end: Date;
}

export interface Column {
  key: string;
  label: string;
  subLabel: string;
  start: Date;
  end: Date;
}

export interface PlanMarker {
  date: string;
  plans: Array<{ id: string; name: string }>;
  leftPx: number;
}

// --- Functions -----------------------------------------------------------

/** Timeline range covering at minimum currentYear, extending for any initiative or top-level plan dates. */
export function computeTimelineRange(
  swimLanes: ReadonlyArray<{ initiatives: ReadonlyArray<{ startDate?: string | null; endDate?: string | null }> }>,
  currentYear: number,
  topLevelPlans: Array<{ timePeriodEnd: string }> = []
): TimelineRange {
  let minYear = currentYear;
  let maxYear = currentYear;

  for (const lane of swimLanes) {
    for (const init of lane.initiatives) {
      if (init.startDate) {
        const y = parseDateOnly(init.startDate).getFullYear();
        if (y < minYear) minYear = y;
      }
      if (init.endDate) {
        const y = parseDateOnly(init.endDate).getFullYear();
        if (y > maxYear) maxYear = y;
      }
    }
  }
  // TODO(C-2c follow-up): plan.timePeriodEnd is used to shrink minYear, which
  // surfaces a plan-end-year earlier than today - likely unintentional vs. the
  // initiative startDate logic above. Extracted verbatim from pre-refactor code;
  // fix should be evaluated separately to avoid behavior drift in this refactor.
  for (const plan of topLevelPlans) {
    const y = parseDateOnly(plan.timePeriodEnd).getFullYear();
    if (y < minYear) minYear = y;
    if (y > maxYear) maxYear = y;
  }

  return {
    start: new Date(minYear, 0, 1),
    end: new Date(maxYear, 11, 31, 23, 59, 59, 999),
  };
}

/** Generates timeline column descriptors for the active view. */
export function generateColumns(range: TimelineRange, viewMode: RoadmapView): Column[] {
  const columns: Column[] = [];
  const startYear = range.start.getFullYear();
  const endYear = range.end.getFullYear();

  if (viewMode === "week") {
    // Iso-ish weeks: walk from Jan 1 of startYear in 7-day strides up to Dec 31 of endYear.
    const cursor = new Date(startYear, 0, 1);
    const stop = new Date(endYear, 11, 31, 23, 59, 59, 999);
    let weekIdx = 0;
    while (cursor <= stop) {
      const weekStart = new Date(cursor);
      const weekEnd = new Date(cursor);
      weekEnd.setDate(weekEnd.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);
      columns.push({
        key: `${weekStart.getFullYear()}-W${weekIdx}`,
        label: `${MONTH_SHORT[weekStart.getMonth()]} ${weekStart.getDate()}`,
        subLabel: `${weekStart.getFullYear()}`,
        start: weekStart,
        end: weekEnd,
      });
      cursor.setDate(cursor.getDate() + 7);
      weekIdx += 1;
    }
  } else if (viewMode === "month") {
    for (let y = startYear; y <= endYear; y++) {
      for (let m = 0; m < 12; m++) {
        columns.push({
          key: `${y}-${m}`,
          label: MONTH_NAMES[m],
          subLabel: y.toString(),
          start: new Date(y, m, 1),
          end: new Date(y, m + 1, 0, 23, 59, 59, 999),
        });
      }
    }
  } else if (viewMode === "quarter") {
    for (let y = startYear; y <= endYear; y++) {
      for (let q = 0; q < 4; q++) {
        const startMonth = q * 3;
        columns.push({
          key: `${y}-Q${q + 1}`,
          label: `Q${q + 1}`,
          subLabel: y.toString(),
          start: new Date(y, startMonth, 1),
          end: new Date(y, startMonth + 3, 0, 23, 59, 59, 999),
        });
      }
    }
  } else {
    // year
    for (let y = startYear; y <= endYear; y++) {
      columns.push({
        key: `${y}`,
        label: y.toString(),
        subLabel: "",
        start: new Date(y, 0, 1),
        end: new Date(y, 11, 31, 23, 59, 59, 999),
      });
    }
  }

  return columns;
}

/**
 * Shift a date-only string by `steps` columns of `view`: the strides
 * generateColumns walks (7 days, 1, 3 or 12 calendar months). A month step
 * from the 31st lands on the last day of a shorter month (date-fns addMonths).
 */
function shiftByViewUnit(iso: string, view: RoadmapView, steps: number): string {
  const d = parseDateOnly(iso);
  if (view === "week") return toDateOnly(addDays(d, 7 * steps));
  const months = view === "month" ? 1 : view === "quarter" ? 3 : 12;
  return toDateOnly(addMonths(d, months * steps));
}

/**
 * Dates after one keyboard step on a roadmap bar. A move shifts the start by
 * one column of the view and keeps the length in days, as a pointer move keeps
 * it; a resize shifts the end and keeps it at least a day after the start, the
 * pointer resize rule in use-drag-timeline.
 */
export function nudgeBarDates(
  startDate: string,
  endDate: string,
  view: RoadmapView,
  step: 1 | -1,
  resize: boolean,
): { startDate: string; endDate: string } {
  const start = parseDateOnly(startDate);
  if (resize) {
    const end = shiftByViewUnit(endDate, view, step);
    const minEnd = toDateOnly(addDays(start, 1));
    return { startDate, endDate: end < minEnd ? minEnd : end };
  }
  const newStart = shiftByViewUnit(startDate, view, step);
  const days = differenceInCalendarDays(parseDateOnly(endDate), start);
  return { startDate: newStart, endDate: toDateOnly(addDays(parseDateOnly(newStart), days)) };
}

export function dateToPixel(date: Date, columns: Column[], columnWidth: number): number {
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (date >= col.start && date <= col.end) {
      const colMs = col.end.getTime() - col.start.getTime();
      const elapsed = date.getTime() - col.start.getTime();
      const fraction = colMs > 0 ? elapsed / colMs : 0;
      return i * columnWidth + fraction * columnWidth;
    }
  }
  if (columns.length === 0) return 0;
  if (date < columns[0].start) return 0;
  return columns.length * columnWidth;
}

export function computeBarPosition(
  startDate: string,
  endDate: string,
  columns: Column[],
  columnWidth: number
): { leftPx: number; widthPx: number } | null {
  const start = parseDateOnly(startDate);
  const end = parseDateOnly(endDate);
  if (columns.length === 0) return null;

  const timelineStart = columns[0].start;
  const timelineEnd = columns[columns.length - 1].end;

  const clampedStart = start < timelineStart ? timelineStart : start;
  const clampedEnd = end > timelineEnd ? timelineEnd : end;

  if (clampedStart > timelineEnd || clampedEnd < timelineStart) return null;

  const leftPx = dateToPixel(clampedStart, columns, columnWidth);
  const rightPx = dateToPixel(clampedEnd, columns, columnWidth);
  const widthPx = Math.max(rightPx - leftPx, 40);
  return { leftPx, widthPx };
}

export function computeTodayPosition(columns: Column[], columnWidth: number): number | null {
  const now = new Date();
  if (columns.length === 0) return null;
  if (now < columns[0].start || now > columns[columns.length - 1].end) return null;
  return dateToPixel(now, columns, columnWidth);
}

export function findTodayColumnIndex(columns: Column[]): number {
  const now = new Date();
  for (let i = 0; i < columns.length; i++) {
    if (now >= columns[i].start && now <= columns[i].end) return i;
  }
  return -1;
}

export function buildHeaderTitle(range: TimelineRange): string {
  const startYear = range.start.getFullYear();
  const endYear = range.end.getFullYear();
  if (startYear === endYear) return `${startYear} Roadmap`;
  return `${startYear} - ${endYear} Roadmap`;
}

export function formatMarkerDate(dateStr: string): string {
  const d = parseDateOnly(dateStr);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

export function formatTooltipDate(dateStr: string): string {
  const d = parseDateOnly(dateStr);
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
