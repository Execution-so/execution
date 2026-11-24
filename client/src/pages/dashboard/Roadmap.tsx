import { ChevronRight, ListFilter, X, ListTree } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { useRoadmapData, useRoadmapInitiativeDateUpdate, type RoadmapData, type RoadmapSwimLane } from "@/hooks/use-api";
import { useDriftFindings } from "@/hooks/use-drift-radar";
import { useDragTimeline, pixelToDate, type DragState } from "@/hooks/use-drag-timeline";
import { toast } from "sonner";
import { useResizeObserver } from "@/hooks/use-resize-observer";
import {
  useDeleteInitiativeDependency,
  useInitiativeDependencies,
  useCreateInitiativeDependency,
} from "@/hooks/use-initiative-dependencies";
import type { InitiativeDependency } from "@/hooks/use-initiative-dependencies";
import { useUserPreferences, useSetUserPreference } from "@/hooks/use-user-preferences";
import { RoadmapDependencyLayer } from "@/components/roadmap/RoadmapDependencyLayer";
import type { InitiativePosition, InitiativeDates } from "@/components/roadmap/RoadmapDependencyLayer";
import { InitiativePickerDialog, canLinkDependency } from "@/components/roadmap/InitiativePickerDialog";
import { EditInitiativeModal } from "@/components/initiatives/EditInitiativeModal";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TooltipProvider } from "@/components/ui/tooltip";
import { tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { EmptyState } from "@/components/ui/empty-state";
import { RoadmapHeader, type RoadmapView } from "@/components/roadmap/RoadmapHeader";
import { RoadmapTipStrip } from "@/components/roadmap/RoadmapTipStrip";
import { RoadmapLoading } from "@/components/roadmap/RoadmapLoading";
import { partitionLanesByActivity } from "@/components/roadmap/lane-activity";
import { RoadmapPlanMarkers } from "@/components/roadmap/RoadmapPlanMarkers";
import { RoadmapKRLane } from "@/components/roadmap/RoadmapKRLane";
import { RoadmapUndatedSection, UNDATED_DEFAULT_DURATION_DAYS } from "@/components/roadmap/RoadmapUndatedSection";
import {
  STATUS_LABELS,
  barPaletteFor,
} from "@/components/roadmap/bar-styling";
import {
  LEFT_WIDTH_DESKTOP,
  LEFT_WIDTH_MOBILE,
  WEEK_COL_WIDTH,
  MONTH_COL_WIDTH,
  QUARTER_COL_WIDTH,
  YEAR_COL_WIDTH,
  MONTH_SHORT,
  computeTimelineRange,
  generateColumns,
  computeTodayPosition,
  findTodayColumnIndex,
  dateToPixel,
  computeBarPosition,
  nudgeBarDates,
  formatMarkerDate,
  type PlanMarker,
} from "@/components/roadmap/timeline-math";
import { toDateOnly, parseDateOnly } from "@/lib/date-only";

// --- Range eyebrow / headline helpers -----------------------------------

/** 1-4 quarter index for a given date. */
function quarterOf(d: Date): number {
  return Math.floor(d.getMonth() / 3) + 1;
}

/**
 * Compact "Q3 - Q4 2026" range label (spec 6.8 eyebrow + headline range).
 * Tighter than `computeTimelineRange` (which always spans full calendar
 * years for column-grid purposes) - this walks the actual dated initiative
 * start/end dates so the label reflects where the work really sits. Falls
 * back to today's quarter when nothing is dated yet (still a valid,
 * data-backed sentence per G12 - never crashes on an empty board).
 */
function formatRoadmapRange(swimLanes: RoadmapSwimLane[]): string {
  let min: Date | null = null;
  let max: Date | null = null;
  for (const lane of swimLanes) {
    for (const init of lane.initiatives) {
      if (init.startDate) {
        const d = parseDateOnly(init.startDate);
        if (!min || d < min) min = d;
      }
      if (init.endDate) {
        const d = parseDateOnly(init.endDate);
        if (!max || d > max) max = d;
      }
    }
  }
  const start = min ?? new Date();
  const end = max ?? start;
  const sy = start.getFullYear();
  const ey = end.getFullYear();
  const sq = quarterOf(start);
  const eq = quarterOf(end);
  if (sy === ey && sq === eq) return `Q${sq} ${sy}`;
  if (sy === ey) return `Q${sq} - Q${eq} ${sy}`;
  return `Q${sq} ${sy} - Q${eq} ${ey}`;
}

/** Arrow keys rest this long before the change is saved: holding a key sends one request. */
const KEY_SAVE_DELAY_MS = 500;

// --- Component ----------------------------------------------------------

export default function Roadmap() {
  const [viewMode, setViewMode] = useState<RoadmapView>("month");
  const { currentWorkspace, activeTeamId } = useAuth();
  const [, setLocation] = useLocation();

  const { data: roadmapData, isLoading } = useRoadmapData(
    currentWorkspace?.id ?? null,
    activeTeamId,
  );
  const { data: driftFindings } = useDriftFindings();

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(new Set());
  const [showInactive, setShowInactive] = useState(false);

  // Status filter - empty set means "show all"
  const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());

  const toggleStatus = (status: string) => {
    setStatusFilter(prev => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  };

  const rawSwimLanes = roadmapData?.swimLanes ?? [];
  const rawUndated = roadmapData?.undatedInitiatives ?? [];
  const topLevelPlans: RoadmapData["topLevelPlans"] = roadmapData?.topLevelPlans ?? [];

  const currentYear = new Date().getFullYear();

  // Apply status filter to swim lanes and undated initiatives.
  const filteredLanes = useMemo(() => {
    if (statusFilter.size === 0) return rawSwimLanes;
    return rawSwimLanes
      .map(lane => ({
        ...lane,
        initiatives: lane.initiatives.filter(i => statusFilter.has(i.status)),
      }))
      .filter(lane => lane.initiatives.length > 0);
  }, [rawSwimLanes, statusFilter]);

  const undatedInitiatives = useMemo(() => {
    if (statusFilter.size === 0) return rawUndated;
    return rawUndated.filter(i => statusFilter.has(i.status));
  }, [rawUndated, statusFilter]);

  // Auto-collapse inactive swim lanes (B2 §4): no initiative activity in 30 days.
  const { active: activeLanes, inactive: inactiveLanes } = useMemo(
    () => partitionLanesByActivity(filteredLanes),
    [filteredLanes],
  );

  const swimLanes = useMemo(
    () => (showInactive ? [...activeLanes, ...inactiveLanes] : activeLanes),
    [activeLanes, inactiveLanes, showInactive],
  );

  const hasLanes = swimLanes.length > 0;
  const hasData = hasLanes || undatedInitiatives.length > 0;
  const hasRawData = rawSwimLanes.length > 0 || rawUndated.length > 0;

  // Headline sentence (G12): "<N> initiatives across <range>." N counts every
  // dated initiative actually plotted on the board (post status-filter, post
  // inactive-lane toggle) - the same set `swimLanes` renders below.
  const initiativeCount = useMemo(
    () => swimLanes.reduce((sum, lane) => sum + lane.initiatives.length, 0),
    [swimLanes],
  );
  const rangeText = useMemo(() => formatRoadmapRange(swimLanes), [swimLanes]);
  const headline = `${initiativeCount} initiatives across ${rangeText}.`;

  // Build a fast lookup: initiativeIds with at least one HIGH-severity drift finding.
  const driftedInitiativeIds = useMemo(() => {
    const set = new Set<string>();
    for (const f of driftFindings ?? []) {
      if (f.severity === "high" && f.initiativeId) set.add(f.initiativeId);
    }
    return set;
  }, [driftFindings]);

  const range = useMemo(
    () => computeTimelineRange(swimLanes, currentYear, topLevelPlans),
    [swimLanes, currentYear, topLevelPlans],
  );
  const columns = useMemo(() => generateColumns(range, viewMode), [range, viewMode]);
  const columnWidth =
    viewMode === "week" ? WEEK_COL_WIDTH
    : viewMode === "month" ? MONTH_COL_WIDTH
    : viewMode === "quarter" ? QUARTER_COL_WIDTH
    : YEAR_COL_WIDTH;
  const todayPx = useMemo(() => computeTodayPosition(columns, columnWidth), [columns, columnWidth]);
  const todayColIndex = useMemo(() => findTodayColumnIndex(columns), [columns]);

  const planMarkers = useMemo<PlanMarker[]>(() => {
    if (columns.length === 0) return [];

    const byDate = new Map<string, Array<{ id: string; name: string }>>();
    for (const p of topLevelPlans) {
      const existing = byDate.get(p.timePeriodEnd);
      if (existing) existing.push({ id: p.id, name: p.name });
      else byDate.set(p.timePeriodEnd, [{ id: p.id, name: p.name }]);
    }

    const timelineStart = columns[0].start;
    const timelineEnd = columns[columns.length - 1].end;

    const markers: PlanMarker[] = [];
    for (const [dateStr, plans] of Array.from(byDate)) {
      const d = new Date(dateStr);
      if (d < timelineStart || d > timelineEnd) continue;
      markers.push({
        date: dateStr,
        plans,
        leftPx: dateToPixel(d, columns, columnWidth),
      });
    }
    return markers.sort((a, b) => a.leftPx - b.leftPx);
  }, [topLevelPlans, columns, columnWidth]);

  // useCallback so RoadmapKRLane's React.memo can hold across re-renders that
  // don't change collapsedLanes. setCollapsedLanes is referentially stable so
  // an empty dep array is correct.
  const toggleLane = useCallback((krId: string) => {
    setCollapsedLanes(prev => {
      const next = new Set(prev);
      if (next.has(krId)) next.delete(krId);
      else next.add(krId);
      return next;
    });
  }, []);

  // --- Dependency layer state -----------------------------------------------

  const wsId = currentWorkspace?.id ?? "";

  /** Hover/focus state for dependency arrow visibility. */
  const [hoveredInitiativeId, setHoveredInitiativeId] = useState<string | null>(null);
  const [focusedInitiativeId] = useState<string | null>(null);

  /** Picker target: initiative ID for which we're adding a dependency. */
  const [pickerTarget, setPickerTarget] = useState<string | null>(null);

  /** Edit modal target: initiative ID to edit. */
  const [editTarget, setEditTarget] = useState<string | null>(null);

  /** ResizeObserver on the timeline body - drives SVG canvas height. */
  const [bodyRef, bodySize] = useResizeObserver<HTMLDivElement>();

  const deleteDep = useDeleteInitiativeDependency(wsId);

  /**
   * Map from initiativeId → pixel position in the timeline area.
   * Rebuilt whenever swim lanes, columns, or column width change.
   * Row ordering: KR header (KR_LANE_HEADER_HEIGHT px) + N initiative rows
   * (INITIATIVE_ROW_HEIGHT px each). All values are approximate from layout
   * constants - precise enough for arrow termination purposes.
   */
  const KR_LANE_HEADER_HEIGHT = 60;
  const INITIATIVE_ROW_HEIGHT = 60;

  const { initiativePositions, initiativeDates, initiativeKrMap } = useMemo(() => {
    const posMap = new Map<string, InitiativePosition>();
    const datesMap = new Map<string, InitiativeDates>();
    const krMap = new Map<string, string>();

    let offsetY = 0;
    for (const lane of swimLanes) {
      // Accumulate KR header.
      offsetY += KR_LANE_HEADER_HEIGHT;

      // Skip initiatives in collapsed lanes.
      const isCollapsed = collapsedLanes.has(lane.keyResult.id);
      if (!isCollapsed) {
        const datedInits = lane.initiatives.filter(
          (i) => Boolean(i.startDate && i.endDate),
        );
        for (const init of datedInits) {
          const pos = (() => {
            if (!init.startDate || !init.endDate) return null;
            try {
              return computeBarPosition(init.startDate, init.endDate, columns, columnWidth);
            } catch {
              return null;
            }
          })();

          if (pos) {
            posMap.set(init.id, {
              leftPx: pos.leftPx,
              widthPx: pos.widthPx,
              topPx: offsetY,
            });
          }
          datesMap.set(init.id, {
            startDate: init.startDate!,
            endDate: init.endDate!,
          });
          krMap.set(init.id, lane.keyResult.id);
          offsetY += INITIATIVE_ROW_HEIGHT;
        }
      }
    }

    return {
      initiativePositions: posMap,
      initiativeDates: datesMap,
      initiativeKrMap: krMap,
    };
  }, [swimLanes, collapsedLanes, columns, columnWidth]);

  function handleDeleteDep(dep: InitiativeDependency) {
    toast.message("Remove this dependency?", {
      action: {
        label: "Remove",
        onClick: () => {
          deleteDep.mutate(
            { depId: dep.id, toInitiativeId: dep.toInitiativeId },
            {
              onError: () => toast.error("Couldn't remove dependency - please try again"),
            },
          );
        },
      },
      cancel: {
        label: "Cancel",
        onClick: () => {},
      },
    });
  }

  // --- Drag-to-reschedule / drag-to-resize -----------------------------------
  const updateMut = useRoadmapInitiativeDateUpdate(wsId, activeTeamId);

  // Stable ref so the schedule-drag effect doesn't re-register listeners every pointermove.
  // useMutation returns a new object reference each render, so putting updateMut directly
  // in the effect deps would trigger cleanup+rebind on every pointermove state update.
  const updateMutateRef = useRef(updateMut.mutate);
  useEffect(() => {
    updateMutateRef.current = updateMut.mutate;
  });

  // No useCallback needed - useDragTimeline captures this via onDragEndRef (line 150
  // of use-drag-timeline.ts: `onDragEndRef.current = onDragEnd` on every render),
  // which handles stale-closure protection without needing memo stability here.
  function onDragEnd(initiativeId: string, startDate: string, endDate: string) {
    if (!wsId) return;
    updateMut.mutate(
      { initiativeId, payload: { startDate, endDate } },
      { onError: () => toast.error("Couldn't update dates - please try again") },
    );
  }

  const dragHelpers = useDragTimeline({
    columns: columns.map((c) => ({ key: c.key, start: c.start, end: c.end })),
    columnWidth,
    viewMode: viewMode === "quarter" ? "quarter" : "month",
    onDragEnd,
  });

  // --- Keyboard move / resize / dependency (WCAG 2.1.1) --------------------

  // Same rule as the PATCH route's requireEditor; the bar adds the pointer
  // path's sync-lock refusal. Undated rows have no bar and take no arrow keys:
  // their Schedule button is the keyboard path to dates.
  const canEdit = currentWorkspace?.role !== "viewer";
  const [announcement, setAnnouncement] = useState("");

  // An arrow-key change renders as the same DragState a pointer drag does
  // (ghost, live badge, no transition) and is saved through onDragEnd once the
  // keys rest for KEY_SAVE_DELAY_MS.
  const [keyDrag, setKeyDrag] = useState<DragState | null>(null);
  const keyDragRef = useRef<DragState | null>(null);
  const keySaveTimerRef = useRef<number | null>(null);
  const onDragEndRef = useRef(onDragEnd);
  const viewModeRef = useRef(viewMode);
  useEffect(() => {
    onDragEndRef.current = onDragEnd;
    viewModeRef.current = viewMode;
  });

  const saveKeyDrag = useCallback(() => {
    if (keySaveTimerRef.current !== null) clearTimeout(keySaveTimerRef.current);
    keySaveTimerRef.current = null;
    const d = keyDragRef.current;
    keyDragRef.current = null;
    setKeyDrag(null);
    if (d && (d.currentStartDate !== d.originalStartDate || d.currentEndDate !== d.originalEndDate)) {
      onDragEndRef.current(d.initiativeId, d.currentStartDate, d.currentEndDate);
    }
  }, []);

  const onKeyNudge = useCallback(
    (id: string, startDate: string, endDate: string, step: 1 | -1, resize: boolean) => {
      const prev = keyDragRef.current?.initiativeId === id ? keyDragRef.current : null;
      if (!prev) saveKeyDrag(); // another bar's pending change goes first
      const next = nudgeBarDates(
        prev?.currentStartDate ?? startDate,
        prev?.currentEndDate ?? endDate,
        viewModeRef.current,
        step,
        resize,
      );
      const drag: DragState = {
        initiativeId: id,
        mode: resize ? "resize-right" : "move",
        originalStartDate: prev?.originalStartDate ?? startDate,
        originalEndDate: prev?.originalEndDate ?? endDate,
        currentStartDate: next.startDate,
        currentEndDate: next.endDate,
        offsetPx: 0,
        keyboard: true,
      };
      keyDragRef.current = drag;
      setKeyDrag(drag);
      const say = resize ? roadmapCopy.keyboard.resized : roadmapCopy.keyboard.moved;
      setAnnouncement(say(formatMarkerDate(next.startDate), formatMarkerDate(next.endDate)));
      if (keySaveTimerRef.current !== null) clearTimeout(keySaveTimerRef.current);
      keySaveTimerRef.current = window.setTimeout(saveKeyDrag, KEY_SAVE_DELAY_MS);
    },
    [saveKeyDrag],
  );

  // "Add a dependency": the bar the menu opened on waits for the next bar
  // confirmed with Enter, which becomes its blocker (the picker's edge).
  const [linkFrom, setLinkFrom] = useState<{ id: string; title: string } | null>(null);
  const { data: deps = [] } = useInitiativeDependencies(wsId || null);
  const createDep = useCreateInitiativeDependency(wsId);

  const onStartLinking = useCallback((id: string, title: string) => {
    setLinkFrom({ id, title });
    setAnnouncement(roadmapCopy.keyboard.pickDependency(title));
  }, []);

  useEffect(() => {
    if (!linkFrom) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setLinkFrom(null);
      setAnnouncement(roadmapCopy.keyboard.cancelled);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [linkFrom]);

  function pickDependency(id: string, title: string) {
    if (!linkFrom) return;
    if (id === linkFrom.id) return setAnnouncement(roadmapCopy.keyboard.self);
    if (!canLinkDependency(deps, id, linkFrom.id)) {
      return setAnnouncement(roadmapCopy.keyboard.refused(linkFrom.title, title));
    }
    const target = linkFrom;
    setLinkFrom(null);
    createDep.mutate(
      { fromInitiativeId: id, toInitiativeId: target.id },
      {
        onSuccess: () => setAnnouncement(roadmapCopy.keyboard.linked(target.title, title)),
        onError: (err) =>
          toast.error(err instanceof Error ? err.message : "Couldn't add dependency - please try again"),
      },
    );
  }
  // Lanes and bars are memoized: give them a stable callback that runs the latest closure.
  const pickDependencyRef = useRef(pickDependency);
  useEffect(() => {
    pickDependencyRef.current = pickDependency;
  });
  const onPickDependency = useCallback(
    (id: string, title: string) => pickDependencyRef.current(id, title),
    [],
  );

  // --- Schedule-drag (undated → dated via drag-from-tray) ------------------

  const [scheduleDrag, setScheduleDrag] = useState<{
    initiativeId: string;
    krId: string;
    pointerX: number;
  } | null>(null);

  // The dragColumns shape mirrors what useDragTimeline receives.
  const dragColumns = useMemo(
    () => columns.map((c) => ({ key: c.key, start: c.start, end: c.end })),
    [columns],
  );

  function onScheduleDragStart(initiativeId: string, krId: string, clientX: number) {
    // Auto-expand the target KR lane if it's collapsed.
    setCollapsedLanes((prev) => {
      if (!prev.has(krId)) return prev; // unchanged - avoid unnecessary re-render
      const next = new Set(prev);
      next.delete(krId);
      return next;
    });
    setScheduleDrag({ initiativeId, krId, pointerX: clientX });
  }

  // Derived phantom bar state while a schedule-drag is active
  const scheduleDragPhantom = useMemo(() => {
    if (!scheduleDrag || dragColumns.length === 0) return null;

    const laneEl = document.querySelector(`[data-kr-lane="${scheduleDrag.krId}"]`);
    // Column 0 starts at the header columns row, not at the body's
    // data-timeline-area (that edge is the sticky info column, H16).
    const originEl = document.querySelector('[data-timeline-origin="true"]');
    if (!laneEl || !originEl) return null;

    const laneRect = laneEl.getBoundingClientRect();
    const originRect = originEl.getBoundingClientRect();
    const pointerXInTimeline = scheduleDrag.pointerX - originRect.left;
    const snapMode: "day" | "week" = viewMode === "month" ? "day" : "week";
    const startDate = pixelToDate(pointerXInTimeline, dragColumns, columnWidth, snapMode);
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + UNDATED_DEFAULT_DURATION_DAYS);

    return {
      top: laneRect.top,
      left: originRect.left + pointerXInTimeline,
      startDate,
      endDate,
    };
  }, [scheduleDrag, dragColumns, columnWidth, viewMode]);

  useEffect(() => {
    if (!scheduleDrag) return;

    const onMove = (e: PointerEvent) => {
      setScheduleDrag((prev) => (prev ? { ...prev, pointerX: e.clientX } : null));
    };

    const onUp = (e: PointerEvent) => {
      const originEl = document.querySelector('[data-timeline-origin="true"]');
      const originRect = originEl?.getBoundingClientRect();
      if (originRect && scheduleDrag && wsId) {
        const pointerXInTimeline = e.clientX - originRect.left;
        // Only schedule if drop is within the timeline area horizontally
        if (pointerXInTimeline >= 0 && dragColumns.length > 0) {
          const snapMode: "day" | "week" = viewMode === "month" ? "day" : "week";
          const startDate = pixelToDate(pointerXInTimeline, dragColumns, columnWidth, snapMode);
          const endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + UNDATED_DEFAULT_DURATION_DAYS);
          updateMutateRef.current(
            {
              initiativeId: scheduleDrag.initiativeId,
              payload: { startDate: toDateOnly(startDate), endDate: toDateOnly(endDate) },
            },
            { onError: () => toast.error("Couldn't schedule - please try again") },
          );
        }
      }
      setScheduleDrag(null);
    };

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScheduleDrag(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onEsc);
    };
  }, [scheduleDrag, dragColumns, columnWidth, viewMode, wsId]);

  // Compute the set of visible KR IDs so the undated section can gate grip handles.
  const visibleKrIds = useMemo(() => {
    const ids = new Set<string>();
    for (const lane of swimLanes) {
      ids.add(lane.keyResult.id);
    }
    return ids;
  }, [swimLanes]);

  // Auto-scroll to today on mount and whenever viewMode changes.
  useEffect(() => {
    if (!scrollContainerRef.current || todayPx === null) return;
    const container = scrollContainerRef.current;
    const containerWidth = container.clientWidth;
    const targetScroll = LEFT_WIDTH_DESKTOP + todayPx - containerWidth / 3;
    container.scrollLeft = Math.max(0, targetScroll);
  }, [todayPx, viewMode, isLoading]);

  const totalColumnsWidth = columns.length * columnWidth;
  const totalWidth = LEFT_WIDTH_DESKTOP + totalColumnsWidth;

  const { data: userPrefs } = useUserPreferences();
  const setUserPref = useSetUserPreference();
  const showAllDeps = userPrefs?.showAllRoadmapDependencies ?? false;

  // Filter popover slot for the header.
  const filtersSlot = (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="roadmap-filters-button"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            padding: "7px 12px",
            borderRadius: 8,
            background: statusFilter.size > 0
              ? `${tokens.accent.violet}1A`
              : tokens.bg.surface,
            border: `1px solid ${statusFilter.size > 0 ? `${tokens.accent.violet}66` : tokens.border.default}`,
            font: '500 12px/1 Inter, system-ui, sans-serif',
            color: statusFilter.size > 0 ? tokens.fg[1] : tokens.fg[3],
            cursor: "pointer",
          }}
        >
          <ListFilter size={12} style={{ color: statusFilter.size > 0 ? tokens.accent.violetLight : tokens.fg.muted }} />
          {roadmapCopy.actions.filters}
          {statusFilter.size > 0 && (
            <span
              style={{
                background: `${tokens.accent.violet}4C`,
                color: tokens.accent.violetLight,
                fontSize: 10,
                padding: "2px 6px",
                borderRadius: 999,
                fontWeight: 600,
              }}
            >
              {statusFilter.size}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2" style={{ background: tokens.bg.surface, borderColor: tokens.border.default }}>
        <div className="mb-2 px-1">
          <span
            style={{
              font: '600 11px/1 "JetBrains Mono", ui-monospace, monospace',
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: tokens.fg[4],
            }}
          >
            Dependencies
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={showAllDeps}
          data-testid="roadmap-show-all-deps-toggle"
          onClick={() =>
            setUserPref.mutate({ showAllRoadmapDependencies: !showAllDeps })
          }
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs transition-colors text-left text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <span>Show all dependencies</span>
          <span
            aria-hidden="true"
            style={{
              width: 26,
              height: 14,
              borderRadius: 999,
              background: showAllDeps ? tokens.accent.violet : tokens.border.strong,
              position: "relative",
              transition: "background 120ms ease",
              flexShrink: 0,
            }}
          >
            <span
              style={{
                position: "absolute",
                top: 1,
                left: showAllDeps ? 13 : 1,
                width: 12,
                height: 12,
                borderRadius: "50%",
                background: "white",
                transition: "left 120ms ease",
              }}
            />
          </span>
        </button>
        <div
          className="my-2"
          style={{ borderTop: `1px solid ${tokens.border.subtle}` }}
        />
        <div className="flex items-center justify-between mb-2 px-1">
          <span
            style={{
              font: '600 11px/1 "JetBrains Mono", ui-monospace, monospace',
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: tokens.fg[4],
            }}
          >
            Filter by status
          </span>
          {statusFilter.size > 0 && (
            <button
              onClick={() => setStatusFilter(new Set())}
              className="flex items-center gap-1"
              style={{ font: '500 11px/1 Inter, system-ui, sans-serif', color: tokens.fg[4], cursor: "pointer" }}
            >
              <X size={10} /> Clear
            </button>
          )}
        </div>
        <div className="space-y-0.5">
          {(["not_started", "in_progress", "blocked", "completed", "cancelled"] as const).map((status) => {
            const isActive = statusFilter.has(status);
            const palette = barPaletteFor(status);
            return (
              <button
                key={status}
                onClick={() => toggleStatus(status)}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs transition-colors text-left",
                  isActive ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <div className="w-2 h-2 rounded-full shrink-0" style={{ background: palette.rail }} />
                <span className="flex-1">{STATUS_LABELS[status]}</span>
                {isActive && (
                  <div
                    className="w-3.5 h-3.5 rounded flex items-center justify-center"
                    style={{ background: tokens.accent.violet }}
                  >
                    <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                      <path d="M1.5 4L3.2 5.7L6.5 2.3" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );

  // ---------------------------------------------------------------------
  return (
    <>
      {/* overflow-x:hidden forcibly clips the wide Gantt (Week/Month views
          can be 4000+px wide) so it can't push the parent container past
          the viewport edge. The Gantt body inside has its own
          overflow-x:auto so users can still scroll the Gantt horizontally
          inside this clipped wrapper. Without this, AppLayout's flex
          parent grows to fit Gantt content and the header's Share button
          slides past the right edge in Week/Month views (Quarter/Year
          totals were small enough not to trigger). */}
      <div style={{ minWidth: 0, maxWidth: "100%", overflowX: "hidden" }}>
        <TopbarSlot>
          <div className="flex items-center gap-2" style={{ font: "450 var(--step--1)/1 var(--sans)" }}>
            <Link href="/dashboard" asChild>
              <a href="/dashboard" className="crumb">Home</a>
            </Link>
            <ChevronRight size={14} className="crumb" aria-hidden="true" />
            <span aria-current="page" className="crumb" style={{ fontWeight: 500 }}>
              {roadmapCopy.title}
            </span>
          </div>
        </TopbarSlot>

        <RoadmapHeader
          eyebrow={rangeText}
          title={headline}
          view={viewMode}
          onViewChange={setViewMode}
          filtersSlot={filtersSlot}
        />

        {hasRawData && !isLoading && (
          <RoadmapTipStrip presenceCount={1} />
        )}

        {/* Keyboard edits announce here; the dependency prompt also shows while it waits. */}
        <p
          aria-live="polite"
          data-testid="roadmap-announcer"
          className={linkFrom ? "py-2 text-(--ink-2)" : "sr-only"}
        >
          {announcement}
        </p>

      {/* Loading */}
      {isLoading && <RoadmapLoading />}

      {/* Empty state - Pace-voiced */}
      {!isLoading && !hasData && (
        <div className="card" style={{ padding: 12 }}>
          {inactiveLanes.length > 0 ? (
            // Every lane folded: the inactive toggle lives inside the board,
            // so offer it here or the lanes are unreachable.
            <EmptyState
              icon={ListTree}
              title={roadmapCopy.empty.allInactive.title}
              description={roadmapCopy.empty.allInactive.description}
              primaryCTA={{
                label: roadmapCopy.inactive.show(inactiveLanes.length),
                onClick: () => setShowInactive(true),
              }}
            />
          ) : statusFilter.size > 0 && hasRawData ? (
            <EmptyState
              icon={ListFilter}
              title={roadmapCopy.empty.noFilterMatches.title}
              description={roadmapCopy.empty.noFilterMatches.description}
              primaryCTA={{
                label: roadmapCopy.empty.noFilterMatches.primaryCTA.label,
                onClick: () => setStatusFilter(new Set()),
              }}
            />
          ) : (
            <EmptyState
              icon={ListTree}
              title={roadmapCopy.empty.noInitiatives.title}
              description={roadmapCopy.empty.noInitiatives.description}
              primaryCTA={{
                label: roadmapCopy.empty.noInitiatives.primaryCTA.label,
                href: "/initiatives",
              }}
            />
          )}
        </div>
      )}

      {/* Gantt body */}
      {!isLoading && hasData && (
        <TooltipProvider>
          <div
            ref={scrollContainerRef}
            data-testid="roadmap-gantt"
            className="card tbl tbl-sticky overflow-y-visible"
          >
            <div style={{ minWidth: hasLanes ? `${totalWidth}px` : undefined }}>

              {hasLanes && (
                <>
                  {/* Column header row */}
                  <div
                    className="flex"
                    style={{ borderBottom: `1px solid ${tokens.border.subtle}`, background: tokens.bg.subtle }}
                  >
                    <div
                      className="th lane-label shrink-0 sticky left-0"
                      style={{
                        width: `${LEFT_WIDTH_DESKTOP}px`,
                        display: "flex",
                        alignItems: "center",
                        zIndex: 20,
                      }}
                    >
                      Key Result / Initiative
                    </div>
                    {/* data-timeline-origin: the left edge of this row IS column 0.
                        Drag math (use-drag-timeline, the schedule drag below)
                        measures pointer pixels from here, not from the body's
                        data-timeline-area, whose left edge is the sticky column. */}
                    <div className="flex" data-timeline-origin="true">
                      {columns.map((col, i) => (
                        <div
                          key={col.key}
                          className="th shrink-0 relative"
                          style={{
                            width: `${columnWidth}px`,
                            color: todayColIndex === i ? tokens.accent.violetLight : undefined,
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                          }}
                        >
                          <span>
                            {viewMode === "month"
                              ? MONTH_SHORT[new Date(col.start).getMonth()]
                              : col.label}
                          </span>
                          {(viewMode === "month" && (i === 0 || col.start.getMonth() === 0)) ||
                           (viewMode === "quarter" && (i === 0 || col.label === "Q1")) ||
                           (viewMode === "week" && (i === 0 || col.start.getMonth() === 0)) ? (
                            <span style={{ font: '500 10px/1 "JetBrains Mono", monospace', color: tokens.fg[4] }}>
                              {col.subLabel}
                            </span>
                          ) : null}
                          {todayColIndex === i && (
                            <span
                              style={{
                                padding: "2px 6px",
                                borderRadius: 999,
                                background: `${tokens.accent.violet}26`,
                                border: `1px solid ${tokens.accent.violet}4C`,
                                font: '600 9px/1 "JetBrains Mono", monospace',
                                color: tokens.accent.violetLight,
                              }}
                            >
                              TODAY
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Plan markers strip */}
                  <RoadmapPlanMarkers
                    planMarkers={planMarkers}
                    totalColumnsWidth={totalColumnsWidth}
                    setLocation={setLocation}
                  />

                  {/* Body */}
                  <div
                    ref={bodyRef}
                    className="relative"
                    data-timeline-area="true"
                    onPointerMove={dragHelpers.onPointerMove}
                    onPointerUp={dragHelpers.onPointerUp}
                  >
                    {/* TODAY vertical line - spans all rows below the header. */}
                    {todayPx !== null && (
                      <div
                        className="absolute top-0 bottom-0 pointer-events-none z-10"
                        style={{
                          left: `${LEFT_WIDTH_DESKTOP + todayPx}px`,
                          width: 1,
                          background: tokens.accent.violetLight,
                          opacity: 0.45,
                          boxShadow: `0 0 8px ${tokens.accent.violetLight}`,
                        }}
                      />
                    )}

                    {/* Plan-marker dashed verticals - drawn under bars (z-5). */}
                    {planMarkers.map((marker) => (
                      <div
                        key={`line-${marker.date}`}
                        className="absolute top-0 bottom-0 pointer-events-none"
                        style={{
                          left: `${LEFT_WIDTH_DESKTOP + marker.leftPx}px`,
                          width: 0,
                          borderRight: `1px dashed ${tokens.status.warningLight}`,
                          opacity: 0.4,
                          zIndex: 5,
                        }}
                      />
                    ))}

                    {/* Dependency SVG arrow layer - sits above gridlines (z-8) but below bars (z-20). */}
                    {wsId && bodySize.height > 0 && (
                      <RoadmapDependencyLayer
                        workspaceId={wsId}
                        height={bodySize.height}
                        width={totalWidth}
                        initiativePositions={initiativePositions}
                        initiativeDates={initiativeDates}
                        initiativeKrMap={initiativeKrMap}
                        collapsedLanes={collapsedLanes}
                        hoveredInitiativeId={hoveredInitiativeId}
                        focusedInitiativeId={focusedInitiativeId}
                        onDeleteDep={handleDeleteDep}
                      />
                    )}

                    {(() => {
                      // Find the lane containing the dragged initiative - only that
                      // lane gets a non-null dragState prop. All other lanes get a
                      // stable `null`, letting their React.memo skip re-renders during
                      // drag (which fires ~60×/sec). Without this filter, every drag
                      // frame would rebuild every lane.
                      const liveDrag = dragHelpers.dragState ?? keyDrag;
                      const draggedLaneId =
                        liveDrag
                          ? initiativeKrMap.get(liveDrag.initiativeId) ?? null
                          : null;

                      return swimLanes.map((lane) => (
                        <RoadmapKRLane
                          key={lane.keyResult.id}
                          lane={lane}
                          isCollapsed={collapsedLanes.has(lane.keyResult.id)}
                          isInactiveLane={inactiveLanes.includes(lane)}
                          driftedInitiativeIds={driftedInitiativeIds}
                          totalColumnsWidth={totalColumnsWidth}
                          columns={columns}
                          columnWidth={columnWidth}
                          setLocation={setLocation}
                          toggleLane={toggleLane}
                          dragState={lane.keyResult.id === draggedLaneId ? liveDrag : null}
                          startDrag={dragHelpers.startDrag}
                          workspaceId={wsId}
                          canEdit={canEdit}
                          onOpenPicker={setPickerTarget}
                          onOpenEdit={setEditTarget}
                          onHoverInitiative={setHoveredInitiativeId}
                          onStartLinking={onStartLinking}
                          linking={linkFrom !== null}
                          onKeyNudge={onKeyNudge}
                          onPickDependency={onPickDependency}
                        />
                      ));
                    })()}
                  </div>

                  {/* Inactive lanes toggle - sits at the bottom of the gantt body. */}
                  {inactiveLanes.length > 0 && (
                    <div
                      className="flex justify-center items-center gap-3"
                      style={{
                        padding: "12px 16px",
                        borderTop: `1px solid ${tokens.border.subtle}`,
                        background: tokens.bg.subtle,
                      }}
                    >
                      <span
                        style={{
                          font: '500 11px/1 "JetBrains Mono", monospace',
                          color: tokens.fg[4],
                          letterSpacing: "0.05em",
                          textTransform: "uppercase",
                        }}
                      >
                        {roadmapCopy.inactive.label}
                      </span>
                      <button
                        type="button"
                        data-testid="roadmap-inactive-toggle"
                        onClick={() => setShowInactive(v => !v)}
                        style={{
                          font: '500 12px/1 Inter, system-ui, sans-serif',
                          color: tokens.accent.violetLight,
                          background: "transparent",
                          border: "none",
                          cursor: "pointer",
                          textDecoration: "underline",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {showInactive
                          ? roadmapCopy.inactive.hide(inactiveLanes.length)
                          : roadmapCopy.inactive.show(inactiveLanes.length)}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Undated initiatives section - leads when there are no lanes (G9). */}
              <RoadmapUndatedSection
                undatedInitiatives={undatedInitiatives}
                setLocation={setLocation}
                visibleKrIds={visibleKrIds}
                canEdit={canEdit}
                onSchedule={(initiativeId, startDate, endDate) =>
                  updateMut.mutate(
                    { initiativeId, payload: { startDate, endDate } },
                    { onError: () => toast.error("Couldn't schedule - please try again") },
                  )
                }
                isScheduling={updateMut.isPending}
                onScheduleDragStart={onScheduleDragStart}
              />
            </div>
          </div>

          {/* Schedule-drag phantom bar overlay */}
          {scheduleDrag && scheduleDragPhantom && (() => {
            const init = undatedInitiatives.find((i) => i.id === scheduleDrag.initiativeId);
            if (!init) return null;
            const palette = barPaletteFor(init.status);
            const startLabel = scheduleDragPhantom.startDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
            const endLabel = scheduleDragPhantom.endDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
            return (
              <div
                aria-hidden="true"
                style={{
                  position: "fixed",
                  top: scheduleDragPhantom.top - 32,
                  left: scheduleDragPhantom.left,
                  pointerEvents: "none",
                  zIndex: 9999,
                  transform: "translateY(-50%)",
                }}
              >
                {/* Live date badge */}
                <div
                  style={{
                    background: tokens.bg.elevated,
                    border: `1px solid ${tokens.accent.violet}`,
                    borderRadius: 6,
                    padding: "3px 8px",
                    font: '600 10px/1.2 "JetBrains Mono", monospace',
                    color: tokens.accent.violetLight,
                    whiteSpace: "nowrap",
                    marginBottom: 4,
                    boxShadow: `0 2px 8px ${tokens.accent.violet}40`,
                  }}
                >
                  {startLabel} → {endLabel}
                </div>
                {/* Phantom bar */}
                <div
                  style={{
                    height: 24,
                    width: 120,
                    borderRadius: 8,
                    background: palette.bg.replace(/,\s*[\d.]+\)\s*$/, ", 0.70)"),
                    border: `1px dashed ${tokens.accent.violetLight}`,
                    boxShadow: `0 4px 16px ${tokens.accent.violet}59`,
                    display: "flex",
                    alignItems: "center",
                    padding: "0 10px",
                    overflow: "hidden",
                  }}
                >
                  <span
                    style={{
                      font: '500 11px/1 Inter, system-ui, sans-serif',
                      color: palette.fg,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {init.title}
                  </span>
                </div>
              </div>
            );
          })()}
        </TooltipProvider>
      )}

      {/* Initiative dependency picker - opens when a "Link as dependency…" is clicked */}
      {pickerTarget && wsId && (
        <InitiativePickerDialog
          open={Boolean(pickerTarget)}
          onOpenChange={(open) => { if (!open) setPickerTarget(null); }}
          targetInitiativeId={pickerTarget}
          workspaceId={wsId}
        />
      )}

      {/* Edit initiative modal - opens from bar right-click "Edit…" */}
      {editTarget && (() => {
        // Find the initiative data from swim lanes so we can pass initialProps.
        const editInit = swimLanes
          .flatMap((l) => l.initiatives)
          .find((i) => i.id === editTarget);
        if (!editInit) return null;
        // Find the current linked KR for this initiative.
        const currentKrId = editInit.keyResultIds?.[0] ?? null;
        return (
          <EditInitiativeModal
            open={Boolean(editTarget)}
            onOpenChange={(open) => { if (!open) setEditTarget(null); }}
            workspaceId={wsId}
            initiativeId={editTarget}
            initialTitle={editInit.title}
            initialDescription={editInit.description ?? null}
            initialEndDate={editInit.endDate ?? null}
            initialKrId={currentKrId}
          />
        );
      })()}

      {/* CSS: at <768px, narrow the sticky left columns to 200px so the
          gantt grid still fits a phone viewport; at <=390px (G9) narrow
          further to 120px, matching spec 6.8's phone label-column width.
          We do this with a media-query stylesheet snippet because Tailwind
          cannot rewrite an inline pixel width responsively. */}
      <style>{`
        @media (max-width: 767px) {
          [data-testid="roadmap-gantt"] [class~="sticky"] {
            width: ${LEFT_WIDTH_MOBILE}px !important;
          }
        }
        @media (max-width: 390px) {
          [data-testid="roadmap-gantt"] .lane-label {
            width: 120px !important;
          }
        }
      `}</style>
      </div>
    </>
  );
}
