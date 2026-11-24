import { useCallback, useRef, useState } from "react";
import { toDateOnly } from "@/lib/date-only";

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
  onDragEnd: (initiativeId: string, startDate: string, endDate: string) => void;
}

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
}: UseDragTimelineOptions): UseDragTimelineReturn {
  const [dragState, setDragState] = useState<DragState | null>(null);

  // Refs to avoid stale closures inside rAF callback
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const columnsRef = useRef(columns);
  const columnWidthRef = useRef(columnWidth);
  const viewModeRef = useRef(viewMode);
  const onDragEndRef = useRef(onDragEnd);

  // Keep refs in sync
  columnsRef.current = columns;
  columnWidthRef.current = columnWidth;
  viewModeRef.current = viewMode;
  onDragEndRef.current = onDragEnd;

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
      };

      dragRef.current = state;
      setDragState(state);
    },
    [getTimelineRect],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;

      // Throttle via requestAnimationFrame
      if (rafRef.current !== null) return;

      const clientX = e.clientX;

      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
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

        // Only update state if dates actually changed
        if (
          drag.currentStartDate !== newStartISO ||
          drag.currentEndDate !== newEndISO
        ) {
          const updated: DragState = {
            ...drag,
            currentStartDate: newStartISO,
            currentEndDate: newEndISO,
          };
          dragRef.current = updated;
          setDragState(updated);
        }
      });
    },
    [getTimelineRect, getSnapMode],
  );

  const onPointerUp = useCallback(() => {
    // Cancel any pending rAF
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const drag = dragRef.current;
    if (!drag) return;

    // Fire callback only if dates changed
    if (
      drag.currentStartDate !== drag.originalStartDate ||
      drag.currentEndDate !== drag.originalEndDate
    ) {
      onDragEndRef.current(
        drag.initiativeId,
        drag.currentStartDate,
        drag.currentEndDate,
      );
    }

    dragRef.current = null;
    setDragState(null);
  }, []);

  const cancelDrag = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    dragRef.current = null;
    setDragState(null);
  }, []);

  return { dragState, startDrag, onPointerMove, onPointerUp, cancelDrag };
}
