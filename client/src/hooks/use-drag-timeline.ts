import { useCallback, useEffect, useRef, useState } from "react";
import { toDateOnly } from "@/lib/date-only";
import { canMoveRows, rowKeyAtPoint } from "@/components/roadmap/row-actions";
import type { RoadmapGroupBy } from "@shared/roadmaps";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DragColumn {
  key: string;
  start: Date;
  end: Date;
}

export type DragMode = "move" | "resize-left" | "resize-right";

export interface DragState {
  initiativeId: string;
  mode: DragMode;
  originalStartDate: string; // ISO date before drag
  originalEndDate: string;
  currentStartDate: string; // proposed dates during drag
  currentEndDate: string;
  offsetPx: number; // pointer offset from bar left edge (for move mode)
  /** Another row under the pointer that a drop would move the initiative to (R2); null over its own row or outside every row. */
  targetRowKey: string | null;
  /** Set by Roadmap.tsx for an arrow-key move waiting to be saved, never by this hook. */
  keyboard?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Converts a pixel offset (relative to the timeline area left edge) into a
 * Date within the provided columns.
 *
 * @param px        Pixel offset from the left edge of the timeline area.
 * @param columns   Ordered array of column descriptors with start/end dates.
 * @param columnWidth  Width of each column in pixels.
 * @param snapMode  "day" snaps to the nearest day boundary, "week" to nearest Monday.
 */
export function pixelToDate(
  px: number,
  columns: DragColumn[],
  columnWidth: number,
  snapMode: "day" | "week",
): Date {
  if (columns.length === 0) {
    return new Date();
  }

  const totalWidth = columns.length * columnWidth;

  // Clamp px to valid range
  const clampedPx = Math.max(0, Math.min(px, totalWidth - 0.01));

  // Determine which column the pixel falls in
  const colIndex = Math.min(
    Math.floor(clampedPx / columnWidth),
    columns.length - 1,
  );
  const col = columns[colIndex];

  // Fraction within the column
  const offsetInCol = clampedPx - colIndex * columnWidth;
  const fraction = columnWidth > 0 ? offsetInCol / columnWidth : 0;

  // Interpolate within the column's date range
  const colMs = col.end.getTime() - col.start.getTime();
  const dateMs = col.start.getTime() + fraction * colMs;

  const result = new Date(dateMs);

  // Zero out time component
  result.setHours(0, 0, 0, 0);

  // Snap to week (nearest Monday) if requested
  if (snapMode === "week") {
    const day = result.getDay(); // 0=Sun .. 6=Sat
    // Distance to nearest Monday (1). Negative = go back, positive = go forward.
    let diffToMonday: number;
    if (day === 0) {
      // Sunday - nearest Monday is tomorrow (+1) or last Monday (-6). Pick closest.
      diffToMonday = 1; // snap forward to Monday
    } else if (day <= 4) {
      // Mon(1)..Thu(4) - snap back to Monday
      diffToMonday = 1 - day;
    } else {
      // Fri(5)..Sat(6) - snap forward to next Monday
      diffToMonday = 8 - day;
    }
    result.setDate(result.getDate() + diffToMonday);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

interface UseDragTimelineOptions {
  columns: DragColumn[];
  columnWidth: number;
  viewMode: "month" | "quarter";
  /** targetRowKey: the other row the bar was dropped on, else null (dates only). */
  onDragEnd: (initiativeId: string, startDate: string, endDate: string, targetRowKey: string | null) => void;
  /** The roadmap's grouping; rows are drop targets only where canMoveRows allows it. */
  groupBy?: RoadmapGroupBy;
  /** False for a viewer or a sync-locked bar: no row change from its drag. */
  canMoveRow?: (initiativeId: string) => boolean;
}

type RowRect = { key: string; top: number; bottom: number };
/** Measured at drag start (R2). crossed: the pointer has been over another row (DS17). */
/** `rows` are viewport rects at drag start; `scrollY` is the page scroll then, so a scroll mid drag is allowed for (I1). */
type RowDrag = { rows: RowRect[]; origin: string | null; startX: number; scrollY: number; crossed: boolean; outside: boolean };

interface UseDragTimelineReturn {
  dragState: DragState | null;
  startDrag: (
    e: React.PointerEvent,
    initiativeId: string,
    mode: DragMode,
    startDate: string,
    endDate: string,
    barLeftPx: number,
  ) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  cancelDrag: () => void;
}

const ONE_DAY_MS = 86_400_000;

export function useDragTimeline({
  columns,
  columnWidth,
  viewMode,
  onDragEnd,
  groupBy,
  canMoveRow,
}: UseDragTimelineOptions): UseDragTimelineReturn {
  const [dragState, setDragState] = useState<DragState | null>(null);

  // Refs to avoid stale closures inside rAF callback
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const columnsRef = useRef(columns);
  const columnWidthRef = useRef(columnWidth);
  const viewModeRef = useRef(viewMode);
  const onDragEndRef = useRef(onDragEnd);
  const rowDragRef = useRef<RowDrag | null>(null);
  const rowRulesRef = useRef({ groupBy, canMoveRow });

  // Keep refs in sync
  columnsRef.current = columns;
  columnWidthRef.current = columnWidth;
  viewModeRef.current = viewMode;
  onDragEndRef.current = onDragEnd;
  rowRulesRef.current = { groupBy, canMoveRow };

  const getSnapMode = useCallback((): "day" | "week" => {
    return viewModeRef.current === "month" ? "day" : "week";
  }, []);

  /**
   * The rect whose left edge is column 0. Bar pixels (barLeftPx, pixelToDate)
   * are measured from there, not from [data-timeline-area], whose left edge
   * is the sticky info column 320 px further left (H16, code review
   * 2026-07-07: resize snapped ~2 months right). Roadmap.tsx marks the header
   * columns row with data-timeline-origin; the area rect is the fallback.
   */
  const getTimelineRect = useCallback((): DOMRect | null => {
    const el =
      document.querySelector("[data-timeline-origin]") ??
      document.querySelector("[data-timeline-area]");
    return el ? el.getBoundingClientRect() : null;
  }, []);

  const startDrag = useCallback(
    (
      e: React.PointerEvent,
      initiativeId: string,
      mode: DragMode,
      startDate: string,
      endDate: string,
      barLeftPx: number,
    ) => {
      // Capture the pointer so we keep receiving events even outside the element
      (e.target as HTMLElement).setPointerCapture(e.pointerId);

      const rect = getTimelineRect();
      const pointerXInTimeline = rect ? e.clientX - rect.left : e.clientX;
      const offsetPx = pointerXInTimeline - barLeftPx;

      const state: DragState = {
        initiativeId,
        mode,
        originalStartDate: startDate,
        originalEndDate: endDate,
        currentStartDate: startDate,
        currentEndDate: endDate,
        offsetPx,
        targetRowKey: null,
      };

      // Only a move drag of a bar that may change rows, in a grouping that has row moves, targets rows (DS17).
      const { groupBy: g, canMoveRow: may } = rowRulesRef.current;
      const rowsOn = mode === "move" && !!g && canMoveRows(g) && (may?.(initiativeId) ?? true);
      // Folded rows are not drop targets (DS17).
      const rows = rowsOn
        ? Array.from(document.querySelectorAll<HTMLElement>("[data-row-key]:not([data-row-folded])"), (el) => {
            const r = el.getBoundingClientRect();
            return { key: el.dataset.rowKey!, top: r.top, bottom: r.bottom };
          })
        : [];
      rowDragRef.current = { rows, origin: rowKeyAtPoint(e.clientY, rows), startX: e.clientX, scrollY: window.scrollY, crossed: false, outside: false };

      dragRef.current = state;
      setDragState(state);
    },
    [getTimelineRect],
  );

  // The last pointer position, so pointer up can apply one a pending frame had not drawn yet (I1).
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const applyPointer = useCallback(
    (clientX: number, clientY: number) => {
      const drag = dragRef.current;
      if (!drag) return;

      const rect = getTimelineRect();
      if (!rect) return;

      const cols = columnsRef.current;
      const colW = columnWidthRef.current;
      const snap = getSnapMode();
      const pointerXInTimeline = clientX - rect.left;

      let newStart: Date;
      let newEnd: Date;

      if (drag.mode === "move") {
        // The pointer is at the bar's left edge + offsetPx
        const barLeftPx = pointerXInTimeline - drag.offsetPx;
        const origStart = new Date(drag.originalStartDate);
        const origEnd = new Date(drag.originalEndDate);
        const durationMs = origEnd.getTime() - origStart.getTime();

        newStart = pixelToDate(barLeftPx, cols, colW, snap);
        newEnd = new Date(newStart.getTime() + durationMs);
        newEnd.setHours(0, 0, 0, 0);
      } else if (drag.mode === "resize-left") {
        newStart = pixelToDate(pointerXInTimeline, cols, colW, snap);
        newEnd = new Date(drag.originalEndDate);
        newEnd.setHours(0, 0, 0, 0);
      } else {
        // resize-right
        newStart = new Date(drag.originalStartDate);
        newStart.setHours(0, 0, 0, 0);
        newEnd = pixelToDate(pointerXInTimeline, cols, colW, snap);
      }

      // Enforce minimum 1-day duration
      if (newEnd.getTime() - newStart.getTime() < ONE_DAY_MS) {
        if (drag.mode === "resize-left") {
          newStart = new Date(newEnd.getTime() - ONE_DAY_MS);
        } else if (drag.mode === "resize-right") {
          newEnd = new Date(newStart.getTime() + ONE_DAY_MS);
        }
        // For "move" mode, duration is preserved so this shouldn't trigger
      }

      const newStartISO = toDateOnly(newStart);
      const newEndISO = toDateOnly(newEnd);

      // R12: the dates stay exactly as they were until the pointer has moved sideways by one snap step.
      const rd = rowDragRef.current;
      const col = cols[0];
      const dayPx = col ? colW / Math.max(1, Math.round((col.end.getTime() - col.start.getTime()) / ONE_DAY_MS)) : 0;
      // Bar moves only; a resize follows the pointer as before (ruling F2-a).
      const still = drag.mode === "move" && rd !== null && Math.abs(clientX - rd.startX) < dayPx * (snap === "week" ? 7 : 1);
      const startISO = still ? drag.originalStartDate : newStartISO;
      const endISO = still ? drag.originalEndDate : newEndISO;

      let targetRowKey: string | null = null;
      if (rd && rd.rows.length) {
        const under = rowKeyAtPoint(clientY + window.scrollY - rd.scrollY, rd.rows);
        if (under && under !== rd.origin) rd.crossed = true;
        rd.outside = under === null;
        targetRowKey = under !== rd.origin ? under : null;
      }

      // Only update state if something changed
      if (
        drag.currentStartDate !== startISO ||
        drag.currentEndDate !== endISO ||
        drag.targetRowKey !== targetRowKey
      ) {
        const updated: DragState = {
          ...drag,
          currentStartDate: startISO,
          currentEndDate: endISO,
          targetRowKey,
        };
        dragRef.current = updated;
        setDragState(updated);
      }
    },
    [getTimelineRect, getSnapMode],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return;
      lastPointRef.current = { x: e.clientX, y: e.clientY };

      // Throttle via requestAnimationFrame
      if (rafRef.current !== null) return;

      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        const p = lastPointRef.current;
        if (p) applyPointer(p.x, p.y);
      });
    },
    [applyPointer],
  );

  const onPointerUp = useCallback(() => {
    // Apply the last position now: a pending frame may not have drawn it (I1), and a wheel
    // scroll with no pointer move changes the row under the pointer.
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const p = lastPointRef.current;
    if (p) applyPointer(p.x, p.y);

    const drag = dragRef.current;
    const rd = rowDragRef.current;
    if (!drag) return;
    dragRef.current = null;
    rowDragRef.current = null;
    lastPointRef.current = null;
    setDragState(null);

    // DS17: crossed into another row, then dropped outside every row: cancel.
    if (rd?.crossed && rd.outside) return;
    // Fire callback only if the row or the dates changed
    if (
      drag.targetRowKey !== null ||
      drag.currentStartDate !== drag.originalStartDate ||
      drag.currentEndDate !== drag.originalEndDate
    ) {
      onDragEndRef.current(
        drag.initiativeId,
        drag.currentStartDate,
        drag.currentEndDate,
        drag.targetRowKey,
      );
    }
  }, [applyPointer]);

  const cancelDrag = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    dragRef.current = null;
    rowDragRef.current = null;
    setDragState(null);
  }, []);

  // Escape drops a pointer drag: the bar returns, nothing saves. Capture phase and preventDefault,
  // so the drag is the topmost layer and the docked panel ignores this Escape (DS15).
  const dragging = dragState !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      cancelDrag();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, cancelDrag]);

  return { dragState, startDrag, onPointerMove, onPointerUp, cancelDrag };
}
