import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  useDragTimeline,
  pixelToDate,
  type DragColumn,
} from "./use-drag-timeline";
import { toDateOnly } from "@/lib/date-only";

// ---------------------------------------------------------------------------
// Shared fixture
// ---------------------------------------------------------------------------

const mkColumns = (): DragColumn[] => [
  { key: "2026-1", start: new Date(2026, 0, 1), end: new Date(2026, 0, 31, 23, 59, 59, 999) },
  { key: "2026-2", start: new Date(2026, 1, 1), end: new Date(2026, 1, 28, 23, 59, 59, 999) },
  { key: "2026-3", start: new Date(2026, 2, 1), end: new Date(2026, 2, 31, 23, 59, 59, 999) },
];

// ---------------------------------------------------------------------------
// pixelToDate — day mode
// ---------------------------------------------------------------------------

describe("pixelToDate (day mode)", () => {
  const cols = mkColumns();
  const colW = 150;

  it("returns column start at pixel 0", () => {
    const d = pixelToDate(0, cols, colW, "day");
    expect(toDateOnly(d)).toBe("2026-01-01");
  });

  it("interpolates mid-column (Jan, px=75 ≈ mid-month)", () => {
    const d = pixelToDate(75, cols, colW, "day");
    expect(d.getDate()).toBeGreaterThan(10);
    expect(d.getDate()).toBeLessThan(25);
  });

  it("clamps when pixel exceeds total width (stays in last column = March)", () => {
    const d = pixelToDate(99999, cols, colW, "day");
    expect(d.getMonth()).toBe(2); // March = index 2
  });

  it("clamps to column start when pixel is negative", () => {
    const d = pixelToDate(-100, cols, colW, "day");
    expect(toDateOnly(d)).toBe("2026-01-01");
  });

  it("result has time component zeroed", () => {
    const d = pixelToDate(50, cols, colW, "day");
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getMilliseconds()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// pixelToDate — week mode (snaps to Monday)
// ---------------------------------------------------------------------------

describe("pixelToDate (week mode)", () => {
  const cols = mkColumns();
  const colW = 150;

  it("snaps to nearest Monday", () => {
    // Jan 1 2026 is a Thursday. Mid-column (~px 75) lands ~mid-month.
    // Week-snap must return a Monday.
    const d = pixelToDate(75, cols, colW, "week");
    expect(d.getDay()).toBe(1); // Monday
  });

  it("all sampled pixels in week mode return Mondays", () => {
    for (let px = 0; px < 450; px += 10) {
      const d = pixelToDate(px, cols, colW, "week");
      expect(d.getDay()).toBe(1);
    }
  });

  it("result has time component zeroed", () => {
    const d = pixelToDate(100, cols, colW, "week");
    expect(d.getHours()).toBe(0);
    expect(d.getSeconds()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// useDragTimeline — hook state machine
// ---------------------------------------------------------------------------

describe("useDragTimeline", () => {
  const cols = mkColumns();
  const colW = 150;
  let onDragEnd: ReturnType<typeof vi.fn>;
  let timelineEl: HTMLDivElement;

  // Helper: build a minimal PointerEvent-like object for startDrag.
  // setup.ts globally stubs setPointerCapture on HTMLElement.prototype,
  // so we can use a real element as the target.
  const makePointerEvent = (clientX: number) => ({
    target: document.createElement("div"),
    pointerId: 1,
    clientX,
  }) as unknown as React.PointerEvent;

  beforeEach(() => {
    onDragEnd = vi.fn();

    // Mount a [data-timeline-area] element so the hook can read getBoundingClientRect.
    // jsdom returns zeros from getBoundingClientRect by default, which is fine —
    // we just need the element to exist so getTimelineRect() doesn't return null.
    timelineEl = document.createElement("div");
    timelineEl.setAttribute("data-timeline-area", "true");
    document.body.appendChild(timelineEl);
  });

  afterEach(() => {
    document.body.removeChild(timelineEl);
  });

  it("initial dragState is null", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );
    expect(result.current.dragState).toBeNull();
  });

  it("startDrag initializes drag state with correct fields", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(50), "init-1", "move", "2026-01-15", "2026-02-15", 0);
    });

    const ds = result.current.dragState;
    expect(ds).not.toBeNull();
    expect(ds!.initiativeId).toBe("init-1");
    expect(ds!.mode).toBe("move");
    expect(ds!.originalStartDate).toBe("2026-01-15");
    expect(ds!.originalEndDate).toBe("2026-02-15");
    expect(ds!.currentStartDate).toBe("2026-01-15");
    expect(ds!.currentEndDate).toBe("2026-02-15");
  });

  it("startDrag works for resize-left mode", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(30), "init-2", "resize-left", "2026-01-10", "2026-01-30", 20);
    });

    expect(result.current.dragState!.mode).toBe("resize-left");
    expect(result.current.dragState!.initiativeId).toBe("init-2");
  });

  it("cancelDrag clears state back to null", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(50), "init-1", "move", "2026-01-15", "2026-02-15", 0);
    });
    expect(result.current.dragState).not.toBeNull();

    act(() => result.current.cancelDrag());
    expect(result.current.dragState).toBeNull();
  });

  it("onPointerUp clears state back to null", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(50), "init-1", "move", "2026-01-15", "2026-02-15", 0);
    });

    act(() => result.current.onPointerUp());
    expect(result.current.dragState).toBeNull();
  });

  it("onPointerUp does NOT fire onDragEnd when dates are unchanged", () => {
    // startDrag initialises currentStart/End to the same as originalStart/End.
    // Without any pointer movement, onPointerUp should not fire the callback.
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(50), "init-1", "move", "2026-01-15", "2026-02-15", 0);
    });
    act(() => result.current.onPointerUp());

    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("cancelDrag does NOT fire onDragEnd", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );

    act(() => {
      result.current.startDrag(makePointerEvent(50), "init-1", "move", "2026-01-15", "2026-02-15", 0);
    });
    act(() => result.current.cancelDrag());

    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("onPointerUp is safe to call with no active drag (no crash)", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );
    // No startDrag — should not throw
    expect(() => act(() => result.current.onPointerUp())).not.toThrow();
  });

  it("cancelDrag is safe to call with no active drag (no crash)", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );
    expect(() => act(() => result.current.cancelDrag())).not.toThrow();
  });

  it("returns onPointerMove function from hook", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd }),
    );
    expect(typeof result.current.onPointerMove).toBe("function");
  });
});

// H16 (docs/code-review-2026-07-07.md): the drag hook measured the pointer
// from [data-timeline-area], whose left edge is the 320 px sticky info
// column, while bar pixels start at column 0 (320 px further right). Move
// mode cancels the offset (pointer delta), the resize modes did not: one
// pixel of resize snapped the edge ~2 months right and Save committed it.
describe("useDragTimeline resize origin (H16)", () => {
  const cols = mkColumns();
  const colW = 150;
  const LEFT = 320;
  let els: HTMLElement[] = [];

  const mount = (attr: string, left: number) => {
    const el = document.createElement("div");
    el.setAttribute(attr, "true");
    el.getBoundingClientRect = () => ({ left, top: 0, right: left + 1000, bottom: 100, width: 1000, height: 100, x: left, y: 0, toJSON() {} }) as DOMRect;
    document.body.appendChild(el);
    els.push(el);
    return el;
  };

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
    mount("data-timeline-area", 0); // sticky column starts here
    mount("data-timeline-origin", LEFT); // column 0 starts here
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    els.forEach((el) => el.remove());
    els = [];
  });

  const pe = (clientX: number) =>
    ({ target: document.createElement("div"), pointerId: 1, clientX }) as unknown as React.PointerEvent;

  it("resize-right lands on the column under the pointer, not 320 px to the right", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd: vi.fn() }),
    );
    // Bar spans Jan (leftPx 0); grab its right edge at the Feb boundary.
    act(() => result.current.startDrag(pe(LEFT + colW), "init-1", "resize-right", "2026-01-01", "2026-01-31", 0));
    // Drag the edge to the Mar boundary.
    act(() => result.current.onPointerMove(pe(LEFT + 2 * colW)));

    expect(result.current.dragState?.currentEndDate).toBe("2026-03-01");
    expect(result.current.dragState?.currentStartDate).toBe("2026-01-01");
  });

  it("resize-left lands on the column under the pointer", () => {
    const { result } = renderHook(() =>
      useDragTimeline({ columns: cols, columnWidth: colW, viewMode: "month", onDragEnd: vi.fn() }),
    );
    // Bar spans Mar (leftPx 300); grab its left edge, drag it to the Feb boundary.
    act(() => result.current.startDrag(pe(LEFT + 2 * colW), "init-1", "resize-left", "2026-03-01", "2026-03-31", 2 * colW));
    act(() => result.current.onPointerMove(pe(LEFT + colW)));

    expect(result.current.dragState?.currentStartDate).toBe("2026-02-01");
    expect(result.current.dragState?.currentEndDate).toBe("2026-03-31");
  });
});
