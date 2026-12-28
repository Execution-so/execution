import { ReviewButton } from "@/components/roadmap/RoadmapReview";
import { usePersonalViews, usePlanningBoard } from "@/hooks/use-roadmap-planning";
import { PersonalFilters, filterWork } from "@/components/roadmap/PersonalFilters";
import type { PersonalFilters as FilterValues } from "@shared/roadmap-planning";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { ChevronRight, ListFilter, ListTree } from "lucide-react";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Link, useLocation, useRoute, useSearch } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import {
  useRoadmapData,
  usePlans,
  useRoadmapInitiativeMove,
  useTeams,
  useWorkspaceMembers,
  type Initiative,
  type RoadmapMovePayload,
  type RoadmapData,
  type RoadmapSwimLane,
} from "@/hooks/use-api";
import { useRoadmap, useRenameRoadmap } from "@/hooks/use-roadmaps";
import { parseRoadmapConfig, type RoadmapConfig, type RemovedFilterIds } from "@shared/roadmaps";
import { initiativeStatusEnum } from "@shared/schema";
import {
  buildRoadmapRows,
  withoutRemovedId,
  type RoadmapRow,
  type RoadmapRowsContext,
} from "@/components/roadmap/roadmap-rows";
import { useRoadmapAutosave } from "@/components/roadmap/use-roadmap-autosave";
import { useCollapsedRows } from "@/components/roadmap/use-collapsed-rows";
import { RoadmapScopeLine } from "@/components/roadmap/RoadmapScopeLine";
import { RoadmapConfigurePanel, RoadmapSaveError } from "@/components/roadmap/RoadmapConfigurePanel";
import { RoadmapInitiativePanel } from "@/components/roadmap/RoadmapInitiativePanel";
import { useRoadmapPanel } from "@/components/roadmap/use-roadmap-panel";
import {
  canMoveRows,
  createPrefill,
  rowMovePayload,
  sendUndo,
  undoPayload,
  type MoveBefore,
} from "@/components/roadmap/row-actions";
import { RoadmapRowMoveDialog, type RowMoveChange } from "@/components/roadmap/RoadmapRowMoveDialog";
import { isInitiativeSyncLocked } from "@/lib/sync-locked";
import type { InitiativeStatus } from "@/components/roadmap/board-columns";
import { useInitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TEAM_COLORS, tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { EmptyState } from "@/components/ui/empty-state";
import { RoadmapSharePanel } from "@/components/roadmap/RoadmapSharePanel";
import { RoadmapHeader, type RoadmapView } from "@/components/roadmap/RoadmapHeader";
import { RoadmapTipStrip } from "@/components/roadmap/RoadmapTipStrip";
import { RoadmapLoading } from "@/components/roadmap/RoadmapLoading";
import { RoadmapBoard, RoadmapBoardLoading, type BoardInitiative } from "@/components/roadmap/RoadmapBoard";
import { boardCardCount, boardShows, isOverdue, nnlColumnOf, todayLocal } from "@/components/roadmap/board-columns";
import { isLaneInactive } from "@/components/roadmap/lane-activity";
import { RoadmapPlanMarkers } from "@/components/roadmap/RoadmapPlanMarkers";
import { RoadmapKRLane } from "@/components/roadmap/RoadmapKRLane";
import { RoadmapUndatedSection, UNDATED_DEFAULT_DURATION_DAYS } from "@/components/roadmap/RoadmapUndatedSection";
import { barPaletteFor } from "@/components/roadmap/bar-styling";
import {
  KR_LANE_HEADER_HEIGHT,
  INITIATIVE_ROW_HEIGHT,
  LEFT_WIDTH_DESKTOP,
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
function formatRoadmapRange(swimLanes: ReadonlyArray<Pick<RoadmapSwimLane, "initiatives">>): string {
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

const DEFAULT_CONFIG = parseRoadmapConfig({});
const NO_REMOVED: RemovedFilterIds = { teamIds: [], ownerIds: [], planIds: [] };
const NO_LANES: RoadmapSwimLane[] = [];
const NO_INITIATIVES: Initiative[] = [];
const NO_PLANS: RoadmapData["topLevelPlans"] = [];
const ALL_STATUSES = [...initiativeStatusEnum.enumValues];
type Dated = BoardInitiative & { startDate: string; endDate: string };
const isDated = (i: BoardInitiative): i is Dated => Boolean(i.startDate && i.endDate);

/** A row move waiting in the confirm; no payload yet while "Move to row…" lists the rows. */
type RowMove = {
  id: string;
  title: string;
  from: RoadmapRow;
  before: MoveBefore;
  payload?: RoadmapMovePayload;
  /** An owner move's new owner name, for the optimistic row only (M1). */
  ownerName?: string | null;
  changes: RowMoveChange[];
};
const ROW_FIELD = {
  key_result: roadmapCopy.rowMove.fields.keyResult,
  team: roadmapCopy.rowMove.fields.team,
  owner: roadmapCopy.rowMove.fields.owner,
  status: roadmapCopy.rowMove.fields.status,
} as Record<string, string>;
const dateRange = (start: string, end: string) => `${formatMarkerDate(start)} - ${formatMarkerDate(end)}`;

// --- Component ----------------------------------------------------------

/** Keyed by the route id: local state and a pending autosave never carry to the next roadmap. */
export default function Roadmap() {
  const [, params] = useRoute("/roadmap/:id");
  const { currentWorkspace, user } = useAuth();
  return <RoadmapPage key={[currentWorkspace?.id, user?.id, params?.id].join("/")} />;
}

function RoadmapPage() {
  const { currentWorkspace, activeTeamId, workspaceTeams, user } = useAuth();
  const [frameRef, frame] = useResizeObserver<HTMLDivElement>();
  const agenda = frame.width > 0 && frame.width < 620;
  const query = new URLSearchParams(useSearch());
  const mine = query.has("mine");
  const personalId = query.get("personal");
  const { list: personalViews } = usePersonalViews();
  const [localFilters, setLocalFilters] = useState<FilterValues | null>(null);
  const [, setLocation] = useLocation();
  const [, params] = useRoute("/roadmap/:id");
  const routeId = params?.id ?? "default";
  const wantsRename = new URLSearchParams(useSearch()).get("rename") === "1";
  const wsId = currentWorkspace?.id ?? "";
  // Same rule as the PATCH routes' requireEditor.
  const canEdit = !!currentWorkspace?.role && currentWorkspace.role !== "viewer";

  // --- The saved roadmap and its config (one save path, R8) ----------------
  const roadmapQ = useRoadmap(routeId);
  const saved = roadmapQ.data;
  const {
    config: synced,
    setConfig: persist,
    status,
    retry,
    conflict,
    discardConflict,
  } = useRoadmapAutosave(saved?.id ?? "", saved?.config ?? DEFAULT_CONFIG, saved?.revision);
  const [draft, setDraft] = useState<{ config: RoadmapConfig; revision: number } | null>(null);
  const config = draft?.config ?? synced;
  const setConfig = (next: RoadmapConfig) => {
    setDraft({ config: next, revision: draft?.revision ?? saved?.revision ?? 0 });
  };
  useEffect(() => {
    if (!draft && status !== "saving" && status !== "error") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, status]);
  const pendingActions = conflict ? (
    <div role="alert" className="alert-drift mb-3">
      Someone changed this roadmap. Your edits are still shown here and have not been saved.
      <button
        className="btn btn-line mt-2"
        onClick={() => {
          void roadmapQ.refetch().then((result) => {
            if (result.isError) return toast.error(roadmapCopy.page.loadFailed);
            setDraft(null);
            discardConflict();
          });
        }}
      >
        Discard my edits and reload
      </button>
    </div>
  ) : draft && canEdit ? (
    <div className="flex flex-wrap gap-2 items-center my-3" role="group" aria-label="Unsaved roadmap settings">
      <span className="caption">Preview only · Personal filters stay private.</span>
      {saved?.shared &&
        (config.groupBy !== saved.config.groupBy ||
          config.colorBy !== saved.config.colorBy ||
          config.card.progress !== saved.config.card.progress) && (
          <p className="caption">
            These display changes will hide work on the public link until you review and create a new link.
          </p>
        )}
      <button
        disabled={status === "saving"}
        className="btn btn-ink btn-sm"
        onClick={() => {
          persist(config, draft.revision);
          setDraft(null);
        }}
      >
        Save for everyone
      </button>
      <button className="btn btn-line btn-sm" onClick={() => setDraft(null)}>
        Discard
      </button>
    </div>
  ) : null;
  const removed = saved?.removed ?? NO_REMOVED;
  // Kanban or Now, Next, Later draws the board in place of the timeline; null while loading or on a timeline.
  const boardView = saved && saved.viewType !== "timeline" ? saved.viewType : null;
  const rename = useRenameRoadmap();
  // ?rename=1 is a one-shot request: once the name has opened, drop it so Copy link and reload never carry it.
  // The panel hook writes the URL, so ?initiative= and ?rename=1 clear separately.
  const panelApi = useRoadmapPanel({ dropRename: wantsRename && !!saved });
  const { panel } = panelApi;
  const openId = panel?.kind === "view" ? panel.initiativeId : null;
  // Owned by the page so a switch or a close never drops a queued PATCH (E1).
  const saveQueue = useInitiativeSaveQueue(wsId);

  // Zoom and the inactive toggle start from the config; the page changes them for this visit only.
  const [viewOverride, setViewMode] = useState<RoadmapView | null>(null);
  const viewMode = viewOverride ?? config.zoom;
  const [inactiveOverride, setShowInactive] = useState<boolean | null>(null);
  const showInactive = inactiveOverride ?? config.showInactiveLanes;

  const roadmapDataQ = useRoadmapData(currentWorkspace?.id ?? null, activeTeamId);
  const roadmapData = roadmapDataQ.data;
  const driftQ = useDriftFindings();
  const driftFindings = driftQ.data;
  const configOpen = panel?.kind === "configure";
  const configureRef = useRef<HTMLButtonElement>(null);
  // Team rows need team names (R4); team colours and owner qualifiers fill in when they arrive.
  // The Configure panel lists them all as filter options.
  const teamsQ = useTeams(config.groupBy === "team" || config.colorBy === "team" || configOpen ? wsId : null);
  const membersQ = useWorkspaceMembers(config.groupBy === "owner" || configOpen ? wsId : null);
  const plansQ = usePlans(configOpen ? wsId : null);
  const teamsFailed = config.groupBy === "team" && teamsQ.isError;

  const missing = roadmapQ.error?.status === 404;
  const loadFailed = roadmapDataQ.isError || teamsFailed || (roadmapQ.isError && !missing);
  const isLoading = roadmapQ.isPending || roadmapDataQ.isLoading || (config.groupBy === "team" && teamsQ.isPending);
  const ready = !isLoading && !loadFailed;

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [collapsedRows, toggleLane] = useCollapsedRows(saved?.id ?? routeId, config.groupBy);

  const sourceLanes = roadmapData?.swimLanes ?? NO_LANES;
  const personalView = personalViews.data?.find((v) => v.id === personalId && v.roadmapId === saved?.id);
  const personal = useMemo(
    () => localFilters ?? personalView?.filters ?? (mine ? { mine: true } : {}),
    [localFilters, personalView, mine],
  );
  const unavailablePersonal = !!personalId && !personalView && !localFilters;
  const activePersonal = Object.values(personal).some(Boolean);
  const selected = useMemo(
    () =>
      filterWork(
        sourceLanes,
        roadmapData?.unlinkedInitiatives ?? [],
        roadmapData?.dependencies ?? [],
        personal,
        user?.id ?? "",
      ),
    [sourceLanes, roadmapData, personal, user?.id],
  );
  const rawSwimLanes = unavailablePersonal ? NO_LANES : selected.lanes;
  const unlinked = unavailablePersonal ? NO_INITIATIVES : selected.unlinked;
  const totalCount = new Set(
    [
      ...sourceLanes.flatMap((l) => l.initiatives),
      ...(roadmapData?.unlinkedInitiatives ?? []),
      ...(roadmapData?.undatedInitiatives ?? []),
    ].map((i) => i.id),
  ).size;
  const { board: planning } = usePlanningBoard(wsId);
  const milestones = useMemo(
    () =>
      planning.data?.items.flatMap((i) =>
        i.kind === "milestone" ? [{ id: "milestone-" + i.id, name: i.title, timePeriodEnd: i.date }] : [],
      ) ?? [],
    [planning.data],
  );

  const rawUndated = useMemo(
    () =>
      unavailablePersonal
        ? NO_INITIATIVES
        : filterWork(
            [],
            roadmapData?.undatedInitiatives ?? NO_INITIATIVES,
            roadmapData?.dependencies ?? [],
            personal,
            user?.id ?? "",
          ).unlinked,
    [unavailablePersonal, roadmapData, personal, user?.id],
  );
  const topLevelPlans = useMemo(
    () => [...(roadmapData?.topLevelPlans ?? NO_PLANS), ...milestones],
    [roadmapData?.topLevelPlans, milestones],
  );

  const currentYear = new Date().getFullYear();

  const teams = teamsQ.data?.teams;
  const members = membersQ.data?.members;
  const ctx = useMemo<RoadmapRowsContext>(
    () => ({ teams: teams ?? [], memberEmails: new Map((members ?? []).map((m) => [m.userId, m.email])) }),
    [teams, members],
  );

  // Rows after the saved filters and grouping (D13), all in buildRoadmapRows.
  const { rows: allRows } = useMemo(
    () => buildRoadmapRows(rawSwimLanes, config, ctx, removed),
    [rawSwimLanes, config, ctx, removed],
  );

  // The undated tray goes through the same filters: each initiative rides in a
  // copy of its Key Result's lane. One with no lane here has no plan, so a plan
  // filter drops it (filters fail closed).
  const undatedInitiatives = useMemo(() => {
    const laneOf = new Map(rawSwimLanes.map((l) => [l.keyResult.id, l]));
    const lanes = rawUndated.map((init) => ({
      ...(laneOf.get(init.keyResultIds?.[0] ?? "") ?? ({ planId: "" } as RoadmapSwimLane)),
      initiatives: [init],
    }));
    return buildRoadmapRows(lanes, { ...config, groupBy: "none" }, ctx, removed).rows.flatMap((r) => r.initiatives);
  }, [rawSwimLanes, rawUndated, config, ctx, removed]);

  // Inactive (no activity in 30 days) is judged on the initiatives left after filters.
  const inactiveRows = useMemo(() => new Set(allRows.filter((r) => isLaneInactive(r))), [allRows]);
  const rows = useMemo(
    () => (showInactive ? allRows : allRows.filter((r) => !inactiveRows.has(r))),
    [allRows, inactiveRows, showInactive],
  );

  const hasLanes = rows.length > 0;
  const hasData = hasLanes || undatedInitiatives.length > 0;
  const hasRawData = rawSwimLanes.length > 0 || rawUndated.length > 0;
  const filtersActive = Object.values(config.filters).some((v) => v !== undefined);

  const switcherTeam = activeTeamId ? workspaceTeams.find((t) => t.id === activeTeamId) : undefined;
  const switcherTeamName = switcherTeam && !switcherTeam.isDefault ? switcherTeam.name : null;

  // Headline sentence (G12): "<N> initiatives across <range>." N counts every
  // initiative in the rows on the board (after filters and the inactive toggle).
  const initiativeCount = useMemo(() => rows.reduce((sum, row) => sum + row.initiatives.length, 0), [rows]);
  const rangeText = useMemo(() => formatRoadmapRange(rows), [rows]);
  const headline = agenda
    ? `${initiativeCount} ${initiativeCount === 1 ? "initiative" : "initiatives"} on the agenda.`
    : `${initiativeCount} ${initiativeCount === 1 ? "initiative" : "initiatives"} across ${rangeText}.`;

  // An initiative's Key Result comes from its lane: roadmap-data sends no keyResultIds (C1).
  const { keyResultTitles, keyResultIdOf } = useMemo(() => {
    const titles = new Map<string, string>();
    const ids = new Map<string, string>();
    for (const lane of rawSwimLanes) {
      for (const init of lane.initiatives) {
        titles.set(init.id, lane.keyResult.title);
        ids.set(init.id, lane.keyResult.id);
      }
    }
    return { keyResultTitles: titles, keyResultIdOf: ids };
  }, [rawSwimLanes]);

  // --- Board views: one flat list, no rows, no inactive rule (eng review R1, R2) ---
  const today = todayLocal();
  const boardInitiatives = useMemo<BoardInitiative[]>(
    () =>
      boardView
        ? buildRoadmapRows(rawSwimLanes, { ...config, groupBy: "none" }, ctx, removed)
            .rows.flatMap((r) => r.initiatives)
            .map((i) => ({
              ...i,
              keyResultId: keyResultIdOf.get(i.id) ?? "",
              keyResultTitle: keyResultTitles.get(i.id) ?? null,
            }))
        : [],
    [boardView, rawSwimLanes, config, ctx, removed, keyResultTitles, keyResultIdOf],
  );
  const board = useMemo(() => {
    if (!boardView) return null;
    // The cards the board can place: Now, Next, Later goes by start date.
    const cards = boardView === "kanban" ? boardInitiatives : boardInitiatives.filter(isDated);
    const shown = boardCardCount(
      boardView,
      cards.map((i) => ({ status: i.status, startDate: i.startDate ?? "" })),
      config.filters.statuses,
      today,
    );
    let headline: string;
    if (boardView === "kanban") {
      headline = roadmapCopy.board.headlineKanban(shown, cards.filter((i) => i.status === "blocked").length);
    } else {
      const dated = cards as Dated[];
      const count = (col: string) => dated.filter((i) => nnlColumnOf(i, today) === col).length;
      headline = roadmapCopy.board.headlineNnl(
        count("now"),
        count("next"),
        count("later"),
        dated.filter((i) => isOverdue(i, today)).length,
      );
    }
    return { viewType: boardView, cards, shown, hidden: cards.length - shown, headline };
  }, [boardView, boardInitiatives, config.filters.statuses, today]);
  const showFinished = canEdit
    ? () => setConfig({ ...config, filters: { ...config.filters, statuses: ALL_STATUSES } })
    : undefined;
  const teamColors = useMemo(
    // A team with no colour of its own takes one from the picker's palette by its place in the list.
    () =>
      config.colorBy === "team"
        ? new Map(ctx.teams.map((t, i) => [t.id, t.color ?? TEAM_COLORS[i % TEAM_COLORS.length]]))
        : null,
    [config.colorBy, ctx.teams],
  );
  const visibleWork = useMemo(() => {
    // A board's legend names only the teams of the cards it shows, not of the finished ones it hides.
    const inView = board
      ? board.cards.filter((c) =>
          boardShows(
            board.viewType,
            { status: c.status, startDate: c.startDate ?? "" },
            config.filters.statuses,
            today,
          ),
        )
      : rows.flatMap((r) => r.initiatives);
    return inView;
  }, [board, rows, config.filters.statuses, today]);
  const teamsInView = useMemo(() => {
    const ids = new Set(visibleWork.map((i) => i.teamId));
    return ctx.teams.filter((t) => ids.has(t.id)).map((t) => ({ ...t, color: teamColors?.get(t.id) ?? t.color }));
  }, [visibleWork, ctx.teams, teamColors]);

  // Build a fast lookup: initiativeIds with at least one HIGH-severity drift finding.
  const driftedInitiativeIds = useMemo(() => {
    const set = new Set<string>();
    for (const f of driftFindings ?? []) {
      if (f.severity === "high" && f.initiativeId) set.add(f.initiativeId);
    }
    return set;
  }, [driftFindings]);

  const range = useMemo(
    () => computeTimelineRange(rows, currentYear, topLevelPlans),
    [rows, currentYear, topLevelPlans],
  );
  const columns = useMemo(() => generateColumns(range, viewMode), [range, viewMode]);
  const columnWidth =
    viewMode === "week"
      ? WEEK_COL_WIDTH
      : viewMode === "month"
        ? MONTH_COL_WIDTH
        : viewMode === "quarter"
          ? QUARTER_COL_WIDTH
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
      const d = parseDateOnly(dateStr);
      if (d < timelineStart || d > timelineEnd) continue;
      markers.push({
        date: dateStr,
        plans,
        leftPx: dateToPixel(d, columns, columnWidth),
      });
    }
    return markers.sort((a, b) => a.leftPx - b.leftPx);
  }, [topLevelPlans, columns, columnWidth]);

  // --- Dependency layer state -----------------------------------------------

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
   * Map from initiativeId to pixel position in the timeline area, walking the
   * rows (R2): each row header (KR_LANE_HEADER_HEIGHT) then one row per dated
   * initiative (INITIATIVE_ROW_HEIGHT). initiativeRowMap (initiative id to
   * row key) holds every dated initiative, so the layer can hide arrows into
   * a collapsed row and the drag lookup finds the dragged bar's row.
   */
  const { initiativePositions, initiativeDates, initiativeRowMap } = useMemo(() => {
    const posMap = new Map<string, InitiativePosition>();
    const datesMap = new Map<string, InitiativeDates>();
    const rowMap = new Map<string, string>();

    let offsetY = 0;
    for (const row of rows) {
      offsetY += KR_LANE_HEADER_HEIGHT;
      const isCollapsed = collapsedRows.has(row.key);
      for (const init of row.initiatives) {
        if (!init.startDate || !init.endDate) continue;
        rowMap.set(init.id, row.key);
        if (isCollapsed) continue;
        let pos: ReturnType<typeof computeBarPosition> | null = null;
        try {
          pos = computeBarPosition(init.startDate, init.endDate, columns, columnWidth);
        } catch {
          pos = null;
        }
        if (pos) posMap.set(init.id, { leftPx: pos.leftPx, widthPx: pos.widthPx, topPx: offsetY });
        datesMap.set(init.id, { startDate: init.startDate, endDate: init.endDate });
        offsetY += INITIATIVE_ROW_HEIGHT;
      }
    }

    return { initiativePositions: posMap, initiativeDates: datesMap, initiativeRowMap: rowMap };
  }, [rows, collapsedRows, columns, columnWidth]);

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
  const updateMut = useRoadmapInitiativeMove(wsId, activeTeamId);

  // Stable ref so the schedule-drag effect doesn't re-register listeners every pointermove.
  // useMutation returns a new object reference each render, so putting updateMut directly
  // in the effect deps would trigger cleanup+rebind on every pointermove state update.
  const updateMutateRef = useRef(updateMut.mutate);
  useEffect(() => {
    updateMutateRef.current = updateMut.mutate;
  });

  // No useCallback needed - useDragTimeline captures this via onDragEndRef
  // (`onDragEndRef.current = onDragEnd` on every render), which handles
  // stale-closure protection without needing memo stability here.
  // A drop on another row opens the confirm and sends nothing yet (R2).
  function onDragEnd(initiativeId: string, startDate: string, endDate: string, targetRowKey: string | null = null) {
    if (!wsId) return;
    if (targetRowKey) {
      const base = beginRowMove(initiativeId);
      const plan = base && planRowMove(base, targetRowKey, { startDate, endDate });
      if (plan) setRowMove(plan);
      return;
    }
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
    groupBy: config.groupBy,
    // Read at drag start: viewers and sync-locked bars never change rows.
    canMoveRow: (id) => {
      const init = rows.flatMap((r) => r.initiatives).find((i) => i.id === id);
      return canEdit && !!init && !isInitiativeSyncLocked(init);
    },
  });

  // --- Moving an initiative to another row (R2, DS7, DS18) ------------------
  const [rowMove, setRowMove] = useState<RowMove | null>(null);

  /** What the move will change from: captured when the confirm opens, so Undo sends these values. */
  function beginRowMove(id: string): RowMove | null {
    const from = rows.find((r) => r.initiatives.some((i) => i.id === id));
    const init = from?.initiatives.find((i) => i.id === id);
    if (!from || !init) return null;
    const before: MoveBefore = {
      keyResultId: keyResultIdOf.get(id) ?? "",
      teamId: init.teamId,
      ownerId: init.ownerId ?? "",
      status: init.status as InitiativeStatus,
      progressPercentage: Number(init.progressPercentage),
      startDate: init.startDate ?? "",
      endDate: init.endDate ?? "",
    };
    return { id, title: init.title, from, before, changes: [] };
  }

  /** One PATCH with every changed field, and one confirm line per field (DS18). */
  function planRowMove(base: RowMove, toKey: string, dates?: { startDate: string; endDate: string }): RowMove | null {
    const to = rows.find((r) => r.key === toKey);
    const rowPart = to && rowMovePayload(config.groupBy, base.from, to);
    if (!to || !rowPart) return null;
    const payload: RoadmapMovePayload = { ...rowPart };
    const changes = [{ label: ROW_FIELD[config.groupBy], from: base.from.title, to: to.title }];
    const { startDate, endDate } = base.before;
    if (dates && (dates.startDate !== startDate || dates.endDate !== endDate)) {
      Object.assign(payload, dates);
      changes.push({
        label: roadmapCopy.rowMove.fields.dates,
        from: dateRange(startDate, endDate),
        to: dateRange(dates.startDate, dates.endDate),
      });
    }
    // An initiative already in the target row carries the new owner's name.
    const ownerName = payload.ownerId ? (to.initiatives[0]?.ownerName ?? null) : undefined;
    return { ...base, payload, ownerName, changes };
  }

  // After Move: say whether it still shows once roadmap-data has refetched (R11, DS8). A failed refetch says Moved.
  // One per initiative, so overlapping moves keep their own toast and Undo.
  const [movedNotices, setMovedNotices] = useState<{ id: string; at: number; undo?: () => void }[]>([]);
  function confirmRowMove() {
    const m = rowMove;
    setRowMove(null);
    if (!m?.payload) return;
    const { id, payload, before, ownerName } = m;
    const refetches = Boolean(payload.keyResultId || payload.teamId || payload.ownerId);
    // mutateAsync (the board's pattern): each move keeps its own toast.
    updateMut.mutateAsync({ initiativeId: id, payload, ownerName }).then(
      (res: { initiative?: Initiative }) => {
        // P5: the response has no link field; the move knows it. No initiative back: no Undo, never an empty expected.
        const after = res.initiative && { ...res.initiative, keyResultId: payload.keyResultId ?? before.keyResultId };
        const undo = undoPayload(before, payload);
        const notice = {
          id,
          at: refetches ? Date.now() : 0,
          undo: after && (() => void sendUndo(saveQueue, id, undo, after)),
        };
        setMovedNotices((list) => [...list.filter((n) => n.id !== id), notice]);
      },
      // A 400 or 403 says why, as the panel does; anything else is worth another try.
      (err: { status?: number; message?: string }) =>
        toast.error(err?.status === 400 || err?.status === 403 ? err.message : roadmapCopy.list.failed),
    );
  }

  // Lanes are memoized: a stable callback that runs the latest closure.
  const moveToRowRef = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    moveToRowRef.current = (id) => {
      const base = beginRowMove(id);
      if (base) setRowMove(base);
    };
  });
  const onMoveToRow = useCallback((id: string) => moveToRowRef.current(id), []);

  // R2: while a drag is over another row, the live region names it (DS15).
  const dragTargetKey = dragHelpers.dragState?.targetRowKey ?? null;
  const dragTargetTitle = dragTargetKey ? (rows.find((r) => r.key === dragTargetKey)?.title ?? null) : null;
  const dragBadgeRef = useRef("");
  useEffect(() => {
    if (dragTargetTitle) setAnnouncement((dragBadgeRef.current = roadmapCopy.rowMove.dragBadge(dragTargetTitle)));
    // Cleared with the target, so re-entering the same row is read again; another read-out stays.
    else setAnnouncement((a) => (a === dragBadgeRef.current ? "" : a));
  }, [dragTargetTitle]);

  // --- Keyboard move / resize / dependency (WCAG 2.1.1) --------------------

  // canEdit (above) gates the keys; the bar adds the pointer path's sync-lock
  // refusal. Undated rows have no bar and take no arrow keys: their Schedule
  // button is the keyboard path to dates.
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
        targetRowKey: null,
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
  const onPickDependency = useCallback((id: string, title: string) => pickDependencyRef.current(id, title), []);

  // --- The initiative side panel (DS4, DS8, DS9, DS13) ----------------------

  /** DS8: on the timeline, in the rows left after filters or the undated tray; on a board, a card the board shows. */
  const isShownInView = (id: string) =>
    board
      ? board.cards.some(
          (c) =>
            c.id === id &&
            boardShows(
              board.viewType,
              { status: c.status, startDate: c.startDate ?? "" },
              config.filters.statuses,
              today,
            ),
        )
      : rows.some((r) => r.initiatives.some((i) => i.id === id)) || undatedInitiatives.some((i) => i.id === id);

  function openInitiative(id: string) {
    const rowKey = rows.find((r) => r.initiatives.some((i) => i.id === id))?.key;
    panelApi.open({ kind: "view", initiativeId: id }, { initiativeId: id, rowKey });
  }
  function addToRow(row: RoadmapRow) {
    panelApi.open({ kind: "create", prefill: createPrefill(row), rowTitle: row.title }, { rowKey: row.key });
  }
  const openConfigure = () => panelApi.open({ kind: "configure" });
  // Lanes and bars are memoized: stable callbacks that run the latest closure.
  const panelOpenRef = useRef({ openInitiative, addToRow });
  useEffect(() => {
    panelOpenRef.current = { openInitiative, addToRow };
  });
  const onOpenInitiative = useCallback((id: string) => panelOpenRef.current.openInitiative(id), []);
  const onAddToRow = useCallback((row: RoadmapRow) => panelOpenRef.current.addToRow(row), []);

  useEffect(() => {
    if (!movedNotices.length || roadmapDataQ.isFetching) return;
    const failedAfter = (at: number) => roadmapDataQ.isError && roadmapDataQ.errorUpdatedAt >= at;
    const due = movedNotices.filter((n) => failedAfter(n.at) || (roadmapDataQ.dataUpdatedAt >= n.at && ready));
    if (!due.length) return;
    setMovedNotices((list) => list.filter((n) => !due.includes(n)));
    for (const n of due) {
      const action = n.undo && { label: roadmapCopy.board.undo, onClick: n.undo };
      if (failedAfter(n.at) || isShownInView(n.id)) toast(roadmapCopy.rowMove.moved, { duration: 8000, action });
      else {
        toast(roadmapCopy.rowMove.movedHidden, {
          duration: 8000,
          action,
          cancel: { label: roadmapCopy.panel.editFilters, onClick: openConfigure },
        });
      }
    }
  });

  // R9: after Create, say whether the new initiative shows, once roadmap-data has refetched.
  // A failed refetch says Added. with no hidden message (DS8).
  const [added, setAdded] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => {
    if (!added || roadmapDataQ.isFetching) return;
    const refetchFailed = roadmapDataQ.isError && roadmapDataQ.errorUpdatedAt >= added.at;
    if (!refetchFailed && (roadmapDataQ.dataUpdatedAt < added.at || !ready)) return;
    setAdded(null);
    if (refetchFailed || isShownInView(added.id)) toast.success(roadmapCopy.panel.added);
    else
      toast.success(roadmapCopy.panel.addedHidden, {
        action: { label: roadmapCopy.panel.editFilters, onClick: openConfigure },
      });
  });
  function onCreated(created: { id: string }) {
    panelApi.replace(
      { kind: "view", initiativeId: created.id },
      { initiativeId: created.id, rowKey: panelApi.createRowKey ?? undefined },
    );
    setAdded({ id: created.id, at: Date.now() });
    void roadmapDataQ.refetch();
  }
  function onGone() {
    toast(roadmapCopy.panel.gone);
    panelApi.close();
  }

  // --- Schedule-drag (undated → dated via drag-from-tray) ------------------

  const [scheduleDrag, setScheduleDrag] = useState<{
    initiativeId: string;
    krId: string;
    pointerX: number;
  } | null>(null);

  // The dragColumns shape mirrors what useDragTimeline receives.
  const dragColumns = useMemo(() => columns.map((c) => ({ key: c.key, start: c.start, end: c.end })), [columns]);

  function onScheduleDragStart(initiativeId: string, krId: string, clientX: number) {
    // Auto-expand the target KR lane if it's collapsed.
    if (collapsedRows.has(krId)) toggleLane(krId);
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
    for (const row of rows) if (row.lane) ids.add(row.key);
    return ids;
  }, [rows]);

  // Auto-scroll to today once per roadmap and view. todayPx holds the clock
  // time, so it changes on every data refetch (a save, a drag, a window focus);
  // scrolling on each change threw the user back to today mid edit.
  // A remounted timeline (a new element) scrolls again.
  const scrolledToToday = useRef<{ el: HTMLDivElement; key: string } | null>(null);
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || todayPx === null) return;
    const key = `${routeId}:${viewMode}:${frame.width}`;
    if (scrolledToToday.current?.el === container && scrolledToToday.current.key === key) return;
    scrolledToToday.current = { el: container, key };
    const containerWidth = container.clientWidth;
    const targetScroll = todayPx - Math.max(0, containerWidth - LEFT_WIDTH_DESKTOP) / 3;
    container.scrollLeft = Math.max(0, targetScroll);
  }, [todayPx, viewMode, isLoading, routeId, frame.width, agenda, hasLanes]);

  const totalColumnsWidth = columns.length * columnWidth;
  const totalWidth = LEFT_WIDTH_DESKTOP + totalColumnsWidth;

  const { data: userPrefs } = useUserPreferences();
  const setUserPref = useSetUserPreference();
  const showAllDeps = userPrefs?.showAllRoadmapDependencies ?? false;

  // The dependency toggle is a personal preference, so it sits in the header
  // actions row (shown at every width), not in the shared Configure panel.
  const depsToggle = (
    <button
      type="button"
      role="switch"
      aria-checked={showAllDeps}
      data-testid="roadmap-show-all-deps-toggle"
      onClick={() => setUserPref.mutate({ showAllRoadmapDependencies: !showAllDeps })}
      className="flex min-h-11 items-center gap-2 px-2.5 py-1 rounded-md text-xs md:min-h-0 transition-colors text-left text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <span>{roadmapCopy.page.showAllDeps}</span>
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
  );

  // D9: copy the in-app URL; if the clipboard refuses, show it selected for a manual copy.
  const [linkFallback, setLinkFallback] = useState(false);
  const sharedLocation = new URL(window.location.href);
  sharedLocation.searchParams.delete("personal");
  sharedLocation.searchParams.delete("mine");
  function copyLink() {
    const href = sharedLocation.href;
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(href))
      .then(
        () => toast.success(roadmapCopy.page.linkCopied),
        () => setLinkFallback(true),
      );
  }

  function retryLoad() {
    if (roadmapQ.isError) void roadmapQ.refetch();
    if (roadmapDataQ.isError) void roadmapDataQ.refetch();
    if (teamsFailed) void teamsQ.refetch();
  }

  const crumbs = (
    <TopbarSlot>
      <div className="flex items-center gap-2" style={{ font: "450 var(--step--1)/1 var(--sans)" }}>
        <Link href="/roadmap" asChild>
          <a href="/roadmap" className="crumb">
            {roadmapCopy.page.crumb}
          </a>
        </Link>
        <ChevronRight size={14} className="crumb" aria-hidden="true" />
        <span aria-current="page" className="crumb" style={{ fontWeight: 500 }}>
          {saved?.name ?? roadmapCopy.title}
        </span>
      </div>
    </TopbarSlot>
  );

  // D4: a deleted roadmap, or one from another workspace.
  if (missing) {
    return (
      <div>
        {crumbs}
        <div className="card" style={{ padding: 24 }}>
          <p className="text-(--ink-1)">{roadmapCopy.page.missing}</p>
          <Link href="/roadmap" className="btn btn-line btn-sm mt-3">
            {roadmapCopy.page.backToRoadmaps}
          </Link>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------
  return (
    <>
      {/* overflow-x:clip forcibly clips the wide Gantt (Week/Month views
          can be 4000+px wide) so it can't push the parent container past
          the viewport edge. The Gantt body inside has its own
          overflow-x:auto so users can still scroll the Gantt horizontally
          inside this clipped wrapper. Without this, AppLayout's flex
          parent grows to fit Gantt content and the header's actions
          slide past the right edge in Week/Month views (Quarter/Year
          totals were small enough not to trigger). clip, not hidden:
          hidden would make this a scroll container that never scrolls, and
          the docked side panel's sticky would hold to it, not the page (F2). */}
      <div ref={frameRef} style={{ minWidth: 0, maxWidth: "100%", overflowX: "clip" }}>
        {crumbs}

        <Popover open={linkFallback} onOpenChange={setLinkFallback}>
          <PopoverAnchor asChild>
            <div>
              <RoadmapHeader
                eyebrow={boardView ? roadmapCopy.list.views[boardView] : rangeText}
                title={board?.headline ?? headline}
                view={agenda || boardView || roadmapQ.isPending ? undefined : viewMode}
                onViewChange={setViewMode}
                name={saved?.name ?? ""}
                canRename={canEdit && !!saved}
                onRename={(name) =>
                  saved &&
                  rename.mutate({ id: saved.id, name }, { onError: () => toast.error(roadmapCopy.list.failed) })
                }
                autoFocusName={wantsRename && !!saved}
                onAdd={
                  canEdit && (hasRawData || activePersonal || unlinked.length > 0)
                    ? () =>
                        panelApi.open({
                          kind: "create",
                          prefill: {
                            teamId: config.filters.teamIds?.length === 1 ? config.filters.teamIds[0] : undefined,
                            ownerId:
                              personal.owner ??
                              (config.filters.ownerIds?.length === 1 ? config.filters.ownerIds[0] : undefined),
                            keyResultId: personal.keyResult,
                            planId: config.filters.planIds?.length === 1 ? config.filters.planIds[0] : undefined,
                            status: config.filters.statuses?.length === 1 ? config.filters.statuses[0] : undefined,
                          },
                          rowTitle: saved?.name ?? roadmapCopy.title,
                        })
                    : undefined
                }
                onCopyLink={copyLink}
                shareSlot={
                  saved &&
                  !draft && (
                    <RoadmapSharePanel
                      key={saved.id}
                      roadmap={saved}
                      canEdit={canEdit}
                      saveStatus={status}
                      teamScoped={!!switcherTeamName}
                    />
                  )
                }
                configureSlot={
                  <>
                    {!boardView && !agenda && depsToggle}
                    {saved && (
                      <button
                        ref={configureRef}
                        type="button"
                        className="btn btn-line btn-sm"
                        aria-expanded={configOpen}
                        onClick={() => panelApi.open(configOpen ? null : { kind: "configure" })}
                      >
                        {roadmapCopy.configure.button}
                      </button>
                    )}
                    {!configOpen && !conflict && !draft && <RoadmapSaveError status={status} onRetry={retry} />}
                  </>
                }
              />
            </div>
          </PopoverAnchor>
          <PopoverContent align="end" className="w-80">
            <div className="field">
              <label className="label" htmlFor="roadmap-link-field">
                {roadmapCopy.page.linkLabel}
              </label>
              <input
                id="roadmap-link-field"
                className="input"
                readOnly
                value={sharedLocation.href}
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
          </PopoverContent>
        </Popover>

        <div className="mb-3 flex flex-wrap gap-3 items-center">
          {saved && ready && !panel && (
            <ReviewButton
              ws={wsId}
              canEdit={canEdit}
              name={saved.name}
              roadmapId={saved.id}
              ids={visibleWork.map((i) => i.id)}
            />
          )}
          <Link className="caption underline" href="/roadmap/planning">
            Priorities and milestones
          </Link>
          {boardView === "now_next_later" && (
            <span className="caption">
              Next covers the coming 90 days. Moving a card here reschedules it. Use Priorities for ideas without dates.
            </span>
          )}
        </div>
        {!configOpen && pendingActions}
        {saved && (
          <PersonalFilters
            lanes={sourceLanes}
            unlinked={roadmapData?.unlinkedInitiatives ?? []}
            roadmapId={saved.id}
            value={personal}
            set={setLocalFilters}
          />
        )}
        {unavailablePersonal && (
          <p role="status">
            {personalViews.isPending ? "Loading personal view…" : "Personal view unavailable."}{" "}
            <button className="btn btn-line" onClick={() => setLocalFilters({})}>
              Return to shared view
            </button>
          </p>
        )}
        {unlinked.length > 0 && (
          <details className="card p-3 mb-4">
            <summary className="cursor-pointer">Needs a Key Result · {unlinked.length}</summary>
            <p className="caption my-2">
              Outside this roadmap’s rows and public links.{" "}
              {canEdit ? "Open an initiative to link it." : "An editor can link these initiatives."}
            </p>
            {unlinked.map((i) => (
              <button key={i.id} className="block py-2 underline text-left" onClick={() => onOpenInitiative(i.id)}>
                {i.title}
              </button>
            ))}
          </details>
        )}
        {planning.isError && (
          <p className="caption">
            Milestones could not load.{" "}
            <button className="underline" onClick={() => planning.refetch()}>
              Try again
            </button>
          </p>
        )}
        {milestones.length > 0 && (
          <details className="mb-4">
            <summary className="caption cursor-pointer">Workspace milestones · {milestones.length}</summary>
            {milestones
              .slice()
              .sort((a, b) => a.timePeriodEnd.localeCompare(b.timePeriodEnd))
              .map((m) => (
                <p className="py-1 break-words" key={m.id}>
                  {m.timePeriodEnd} · {m.name}
                </p>
              ))}
          </details>
        )}
        {saved && (
          <RoadmapScopeLine
            teamName={switcherTeamName}
            config={config}
            removed={removed}
            visibleCount={board ? board.shown : initiativeCount}
            totalCount={totalCount}
            hiddenInactiveCount={board || showInactive ? 0 : inactiveRows.size}
            onRemoveId={canEdit ? (kind, id) => setConfig(withoutRemovedId(config, kind, id)) : undefined}
            colorBy={config.colorBy}
            teams={teamsInView}
            // Every card hidden: the board area alone names it and offers Show them (Ruling E).
            hiddenFinishedCount={board && board.shown > 0 ? board.hidden : 0}
            onShowFinished={board && board.shown > 0 ? showFinished : undefined}
            showStatusLegend={!board && !agenda}
          />
        )}

        {ready && hasRawData && !boardView && !agenda && <RoadmapTipStrip />}

        {/* D4 partial: the timeline still shows without drift tags. A gated feature is not a failure. */}
        {driftQ.isError && !driftQ.isFeatureGated && <p className="caption mb-3">{roadmapCopy.page.driftFailed}</p>}

        {/* Keyboard edits announce here; the dependency prompt also shows while it waits. */}
        <p aria-live="polite" data-testid="roadmap-announcer" className={linkFrom ? "py-2 text-(--ink-2)" : "sr-only"}>
          {announcement}
        </p>

        {/* The board and, on desktop, the Configure aside beside it (D14). */}
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            {/* Loading */}
            {/* Until the saved roadmap says which view it is, show no skeleton: either shape could be wrong. */}
            {isLoading &&
              !loadFailed &&
              !roadmapQ.isPending &&
              (boardView ? <RoadmapBoardLoading viewType={boardView} /> : <RoadmapLoading />)}

            {/* Load error: never the empty message, never rows with raw ids. */}
            {loadFailed && (
              <div className="alert-drift">
                <p>{roadmapCopy.page.loadFailed}</p>
                <button type="button" className="btn btn-line btn-sm mt-2" onClick={retryLoad}>
                  {roadmapCopy.page.retry}
                </button>
              </div>
            )}

            {/* Empty state - Pace-voiced */}
            {ready && (board ? board.cards.length === 0 : !hasData) && (
              <div className="card" style={{ padding: 12 }}>
                {!board && inactiveRows.size > 0 ? (
                  // Every row folded: the inactive toggle lives inside the board,
                  // so offer it here or the rows are unreachable.
                  <EmptyState
                    icon={ListTree}
                    title={roadmapCopy.empty.allInactive.title}
                    description={roadmapCopy.empty.allInactive.description}
                    primaryCTA={{
                      label: roadmapCopy.inactive.show(inactiveRows.size),
                      onClick: () => setShowInactive(true),
                    }}
                  />
                ) : activePersonal || unavailablePersonal ? (
                  <p>
                    No matching initiatives.{" "}
                    <button className="btn btn-line" onClick={() => setLocalFilters({})}>
                      Show shared view
                    </button>
                  </p>
                ) : filtersActive && hasRawData ? (
                  <EmptyState
                    icon={ListFilter}
                    title={roadmapCopy.empty.noFilterMatches.title}
                    description={
                      switcherTeamName
                        ? `${roadmapCopy.empty.noFilterMatches.description} ${roadmapCopy.page.teamSwitcher(switcherTeamName)}`
                        : roadmapCopy.empty.noFilterMatches.description
                    }
                    primaryCTA={
                      canEdit
                        ? {
                            label: roadmapCopy.empty.noFilterMatches.primaryCTA.label,
                            onClick: () => setConfig({ ...config, filters: {} }),
                          }
                        : undefined
                    }
                  />
                ) : (
                  <EmptyState
                    icon={ListTree}
                    title={roadmapCopy.empty.noInitiatives.title}
                    description={roadmapCopy.empty.noInitiatives.description}
                    // DS4: create mode with no prefill, named for the roadmap. Viewers get no button.
                    primaryCTA={
                      canEdit && !unlinked.length
                        ? {
                            label: roadmapCopy.empty.noInitiatives.primaryCTA.label,
                            onClick: () =>
                              panelApi.open({
                                kind: "create",
                                prefill: {},
                                rowTitle: saved?.name ?? roadmapCopy.title,
                              }),
                          }
                        : undefined
                    }
                  />
                )}
              </div>
            )}

            {/* Board body: every card is finished and hidden, or the columns. */}
            {ready &&
              board &&
              board.cards.length > 0 &&
              (board.shown === 0 ? (
                <div className="card" style={{ padding: 24 }}>
                  <p className="text-(--ink-1)">{roadmapCopy.board.allHidden}</p>
                  <p className="caption mt-1">{roadmapCopy.board.hiddenFinished(board.hidden)}</p>
                  {showFinished && (
                    <button type="button" className="btn btn-line btn-sm mt-3" onClick={showFinished}>
                      {roadmapCopy.board.showFinished}
                    </button>
                  )}
                </div>
              ) : (
                <RoadmapBoard
                  viewType={board.viewType}
                  initiatives={boardInitiatives}
                  statuses={config.filters.statuses}
                  card={config.card}
                  teamColor={teamColors ? (id) => teamColors.get(id) : null}
                  driftIds={driftedInitiativeIds}
                  canEdit={canEdit}
                  workspaceId={wsId}
                  teamId={activeTeamId}
                  today={today}
                  onOpenInitiative={onOpenInitiative}
                  openInitiativeId={openId}
                  saveQueue={saveQueue}
                />
              ))}

            {/* Gantt body */}
            {ready && !board && hasData && agenda && (
              <div className="grid gap-4">
                {rows.map((row) => (
                  <section className="card min-w-0 p-4" key={row.key}>
                    <h3 className="break-words">{row.title}</h3>
                    <ul className="divide-y divide-(--rule)">
                      {row.initiatives
                        .slice()
                        .sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? ""))
                        .map((i) => (
                          <li key={i.id}>
                            <button
                              className="py-3 w-full text-left break-words"
                              data-open-initiative={i.id}
                              onClick={() => onOpenInitiative(i.id)}
                            >
                              <strong>{i.title}</strong>
                              <p className="caption">
                                {STATUS_LABELS[i.status]} · {i.ownerName ?? "Unassigned"}
                              </p>
                              <p className="caption">
                                {i.startDate} to {i.endDate}
                              </p>
                              {config.groupBy !== "key_result" && (
                                <p className="caption">{keyResultTitles.get(i.id)}</p>
                              )}
                            </button>
                          </li>
                        ))}
                    </ul>
                    {canEdit && (
                      <button className="btn btn-line" onClick={() => onAddToRow(row)}>
                        Add to row
                      </button>
                    )}
                  </section>
                ))}
                {!!inactiveRows.size && (
                  <button className="btn btn-line" onClick={() => setShowInactive(!showInactive)}>
                    {(showInactive ? roadmapCopy.inactive.hide : roadmapCopy.inactive.show)(inactiveRows.size)}
                  </button>
                )}
              </div>
            )}
      {ready && !board && hasData && !agenda && (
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
                      {roadmapCopy.configure.groupBy[config.groupBy]} / Initiative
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
                            <span style={{ font: '500 10px/1 var(--mono)', color: tokens.fg[4] }}>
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
                                font: '600 9px/1 var(--mono)',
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
                        data-testid="roadmap-today"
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
                        initiativeKrMap={initiativeRowMap}
                        collapsedLanes={collapsedRows}
                        hoveredInitiativeId={hoveredInitiativeId}
                        focusedInitiativeId={focusedInitiativeId}
                        onDeleteDep={handleDeleteDep}
                      />
                    )}

                    {(() => {
                      // Find the row containing the dragged initiative - only that
                      // row gets a non-null dragState prop. All other rows get a
                      // stable `null`, letting their React.memo skip re-renders during
                      // drag (which fires ~60x/sec).
                      const liveDrag = dragHelpers.dragState ?? keyDrag;
                      const draggedRowKey = liveDrag ? initiativeRowMap.get(liveDrag.initiativeId) ?? null : null;

                      return rows.map((row) => (
                        <RoadmapKRLane
                          key={row.key}
                          row={row}
                          isCollapsed={collapsedRows.has(row.key)}
                          isInactiveLane={inactiveRows.has(row)}
                          driftedInitiativeIds={driftedInitiativeIds}
                          totalColumnsWidth={totalColumnsWidth}
                          columns={columns}
                          columnWidth={columnWidth}
                          onOpenInitiative={onOpenInitiative}
                          onAddToRow={canEdit ? onAddToRow : undefined}
                          openInitiativeId={openId}
                          isAddTarget={row.key === panelApi.createRowKey}
                          toggleLane={toggleLane}
                          dragState={row.key === draggedRowKey ? liveDrag : null}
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
                          showOwner={config.card.owner}
                          showProgress={config.card.progress}
                          keyResultTitles={keyResultTitles}
                          teamColors={teamColors}
                          isDropTarget={row.key === dragTargetKey}
                          moveLabel={row.key === draggedRowKey && dragTargetTitle ? roadmapCopy.rowMove.dragBadge(dragTargetTitle) : null}
                          onMoveToRow={canEdit && canMoveRows(config.groupBy) ? onMoveToRow : undefined}
                        />
                      ));
                    })()}
                  </div>

                  {/* Inactive lanes toggle - sits at the bottom of the gantt body. */}
                  {inactiveRows.size > 0 && (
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
                          font: '500 11px/1 var(--mono)',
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
                        onClick={() => setShowInactive(!showInactive)}
                        style={{
                          font: '500 12px/1 var(--sans)',
                          color: tokens.accent.violetLight,
                          background: "transparent",
                          border: "none",
                          cursor: "pointer",
                          textDecoration: "underline",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {showInactive
                          ? roadmapCopy.inactive.hide(inactiveRows.size)
                          : roadmapCopy.inactive.show(inactiveRows.size)}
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
                    font: '600 10px/1.2 var(--mono)',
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
                      font: '500 11px/1 var(--sans)',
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
      </div>
      {saved && (
        <RoadmapConfigurePanel
          pendingActions={pendingActions}
          open={configOpen}
          onClose={() => {
            panelApi.open(null);
            configureRef.current?.focus();
          }}
          config={config}
          onChange={(next) => {
            // A panel change to the saved default wins over this visit's page choice.
            if (next.zoom !== config.zoom) setViewMode(null);
            if (next.showInactiveLanes !== config.showInactiveLanes) setShowInactive(null);
            setConfig(next);
          }}
          status={draft || conflict ? "idle" : status}
          onRetry={retry}
          canEdit={canEdit}
          teams={teams ?? []}
          members={members ?? []}
          plans={plansQ.data?.plans ?? []}
          lanes={sourceLanes}
          undated={rawUndated}
          removed={removed}
          viewType={saved.viewType}
        />
      )}
      {wsId && (panel?.kind === "view" || panel?.kind === "create") && (
        <RoadmapInitiativePanel
          open
          workspaceId={wsId}
          teamId={activeTeamId}
          canEdit={canEdit}
          mode={panel}
          onClose={panelApi.close}
          onCreated={onCreated}
          onGone={onGone}
          // Not until the post-Create check has run against the refetched roadmap-data (M1).
          hidden={panel.kind === "view" && ready && !unlinked.some(i=>i.id===panel.initiativeId) && added?.id !== panel.initiativeId && !isShownInView(panel.initiativeId)}
          onEditFilters={openConfigure}
          saveQueue={saveQueue}
          onDirtyChange={panelApi.setDirty}
        />
      )}
      </div>

      {/* P8: a switch the page drives while the create form has typed values asks first. */}
      <AlertDialog open={panelApi.discardQuestion.open} onOpenChange={(o) => !o && panelApi.discardQuestion.keepEditing()}>
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogTitle>{roadmapCopy.panel.discardTitle}</AlertDialogTitle>
          <AlertDialogFooter>
            <AlertDialogCancel>{roadmapCopy.panel.keepEditing}</AlertDialogCancel>
            <AlertDialogAction onClick={panelApi.discardQuestion.discard}>{roadmapCopy.panel.discard}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* The row move confirm (DS18); from "Move to row…" it lists the other rows first. */}
      {rowMove && (
        <RoadmapRowMoveDialog
          open
          title={rowMove.title}
          changes={rowMove.changes}
          rows={rowMove.payload ? undefined : rows.filter((r) => r.key !== rowMove.from.key).map((r) => ({ key: r.key, title: r.title }))}
          onPickRow={(key) => setRowMove((m) => (m && planRowMove(m, key)) ?? m)}
          onConfirm={confirmRowMove}
          onCancel={() => setRowMove(null)}
        />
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
        const editInit = rows
          .flatMap((r) => r.initiatives)
          .find((i) => i.id === editTarget);
        if (!editInit) return null;
        // The current linked KR is its lane's (roadmap-data sends no keyResultIds).
        const currentKrId = keyResultIdOf.get(editInit.id) ?? null;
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

      </div>
    </>
  );
}
