import { memo } from "react";
import { ChevronDown, ChevronRight, Plus, Target } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Pill } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { krDetailCopy } from "@/lib/copy/krDetail";
import { krPillTone, barPaletteFor, STATUS_LABELS, KR_STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { KR_LANE_HEADER_HEIGHT, LEFT_WIDTH_DESKTOP } from "@/components/roadmap/timeline-math";
import { RoadmapInitiativeBar } from "@/components/roadmap/RoadmapInitiativeBar";
import type { DatedInitiative, RoadmapInitiativeBarProps } from "@/components/roadmap/RoadmapInitiativeBar";
import { RoadmapBarContextMenu } from "@/components/roadmap/RoadmapBarContextMenu";
import type { Column } from "@/components/roadmap/timeline-math";
import type { RoadmapRow } from "@/components/roadmap/roadmap-rows";
import { roadmapCopy } from "@/lib/copy/roadmap";
import type { DragState, DragMode } from "@/hooks/use-drag-timeline";
import { isInitiativeSyncLocked } from "@/lib/sync-locked";

interface RoadmapKRLaneProps {
  /** A Key Result row (row.lane set) shows today's header; any other row a group header. */
  row: RoadmapRow;
  isCollapsed: boolean;
  isInactiveLane: boolean;
  driftedInitiativeIds: Set<string>;
  totalColumnsWidth: number;
  columns: Column[];
  columnWidth: number;
  /** Opens an initiative in the roadmap's side panel (bar click, "Open detail"). */
  onOpenInitiative: (initiativeId: string) => void;
  /** Editors only: the row's "+" opens create mode for this row (DS13). Absent, no "+". */
  onAddToRow?: (row: RoadmapRow) => void;
  /** The initiative open in the side panel, for the bar's marker (DS9). */
  openInitiativeId: string | null;
  /** The create form adds to this row: its header gets a 1px rule outline (DS9). */
  isAddTarget: boolean;
  toggleLane: (rowKey: string) => void;
  dragState: DragState | null;
  startDrag: (
    e: React.PointerEvent,
    initiativeId: string,
    mode: DragMode,
    startDate: string,
    endDate: string,
    barLeftPx: number,
  ) => void;
  /** Workspace ID for the context menu's dep query. */
  workspaceId: string;
  /** Whether the current user can edit initiatives (controls "Link as dependency…" disabled state). */
  canEdit: boolean;
  /** Called when user picks "Link as dependency…" from the context menu. */
  onOpenPicker: (initiativeId: string) => void;
  /** Called when user picks "Edit…" from the context menu. */
  onOpenEdit: (initiativeId: string) => void;
  /** Called on pointer-enter/leave to update the hovered initiative for the dep layer. */
  onHoverInitiative: (id: string | null) => void;
  /** Called on "Add a dependency" from the context menu. */
  onStartLinking: (initiativeId: string, title: string) => void;
  linking: boolean;
  onKeyNudge: RoadmapInitiativeBarProps["onKeyNudge"];
  onPickDependency: RoadmapInitiativeBarProps["onPickDependency"];
  showOwner: boolean;
  showProgress: boolean;
  /** Initiative id to its Key Result title, for the D11 line (not shown in Key Result rows). */
  keyResultTitles: Map<string, string>;
  /** Team id to colour in team colour mode, else null. */
  teamColors: Map<string, string | null> | null;
  /** A row drag is over this row: a hairline rule outline (R2), never a left border. */
  isDropTarget: boolean;
  /** For the dragged bar: its badge names the row a drop would move it to (rowMove.dragBadge). */
  moveLabel: string | null;
  /** "Move to row…" for a bar that is not sync-locked; absent for viewers and groupings with no row moves. */
  onMoveToRow?: (initiativeId: string) => void;
}

const chevron = (collapsed: boolean) =>
  collapsed ? (
    <ChevronRight size={12} aria-hidden style={{ color: tokens.fg.muted, flexShrink: 0 }} />
  ) : (
    <ChevronDown size={12} aria-hidden style={{ color: tokens.fg.muted, flexShrink: 0 }} />
  );

const headerCell = {
  width: `${LEFT_WIDTH_DESKTOP}px`,
  padding: "10px 16px",
  display: "flex",
  alignItems: "center",
  gap: 10,
  borderRight: `1px solid ${tokens.border.subtle}`,
  background: tokens.bg.subtle,
  zIndex: 10,
} as const;

type HeaderProps = {
  row: RoadmapRow;
  isCollapsed: boolean;
  toggleLane: (k: string) => void;
  onAddToRow?: (row: RoadmapRow) => void;
  isAddTarget: boolean;
};

const cellStyle = (isAddTarget: boolean) =>
  isAddTarget ? { ...headerCell, outline: "1px solid var(--rule)", outlineOffset: -1 } : headerCell;

/**
 * DS13: the row's "+", a sibling of the fold target so a click never folds the
 * row. 28px visible; under a coarse pointer an invisible ring grows the hit area to 44px.
 */
function AddToRow({ row, onAddToRow }: { row: RoadmapRow; onAddToRow?: (row: RoadmapRow) => void }) {
  if (!onAddToRow) return null;
  return (
    <button
      type="button"
      data-add-to-row={row.key}
      aria-label={roadmapCopy.panel.addToRow(row.title)}
      className="btn btn-line btn-sm relative shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
      style={{ width: 28, height: 28, padding: 0 }}
      onClick={() => onAddToRow(row)}
    >
      <Plus size={14} aria-hidden />
    </button>
  );
}

/** Key Result row header, as before: Key Result, objective, status, progress. */
function KRHeader({ row, isCollapsed, toggleLane, onAddToRow, isAddTarget }: HeaderProps) {
  const lane = row.lane!;
  const kr = lane.keyResult;
  const krProgress = parseFloat(kr.progressPercentage) || 0;
  const krStatusLabel = KR_STATUS_LABELS[kr.status] || kr.status;
  return (
    <div className="lane-label shrink-0 sticky left-0 z-10" style={cellStyle(isAddTarget)}>
      <div
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 self-stretch hover:bg-muted transition-colors"
        onClick={() => toggleLane(row.key)}
      >
        {/* The click reaches this area's handler; the button gives keyboards the same toggle. */}
        <button type="button" aria-expanded={!isCollapsed} aria-label={kr.title} className="inline-flex shrink-0">
          {chevron(isCollapsed)}
        </button>
        <Target size={13} style={{ color: tokens.accent.violetLight, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <Tooltip>
            <TooltipTrigger asChild>
              <h2
                style={{
                  font: '600 12.5px/1.2 var(--sans)',
                  color: tokens.fg[1],
                  margin: 0,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {kr.title}
              </h2>
            </TooltipTrigger>
            <TooltipContent side="right">
              <span className="text-muted-foreground">Objective:</span> {lane.objectiveTitle}
            </TooltipContent>
          </Tooltip>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
            <Pill tone={krPillTone(kr.status)} dot style={{ padding: "2px 7px", font: '500 9.5px/1 var(--sans)' }}>
              {krStatusLabel}
            </Pill>
            <div
              style={{
                flex: 1,
                height: 3,
                background: tokens.border.subtle,
                borderRadius: 999,
                maxWidth: 80,
                overflow: "hidden",
              }}
            >
              <div style={{ width: `${krProgress}%`, height: "100%", background: tokens.accent.violetLight }} />
            </div>
            <span style={{ font: '500 10.5px/1 var(--mono)', color: tokens.accent.violetLight }}>
              {kr.baseline != null && kr.currentValue != null ? `${Math.round(krProgress)}%` : krDetailCopy.empty.noBaseline}
            </span>
          </div>
        </div>
      </div>
      <AddToRow row={row} onAddToRow={onAddToRow} />
    </div>
  );
}

/** Any other row (D13): "<title> · <count>", truncated, full text in a tooltip and the name. */
function GroupHeader({ row, isCollapsed, toggleLane, onAddToRow, isAddTarget }: HeaderProps) {
  const text = roadmapCopy.rows.header(row.title, row.count, row.qualifier);
  return (
    <div className="lane-label shrink-0 sticky left-0 z-10" style={cellStyle(isAddTarget)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-label={text}
            onClick={() => toggleLane(row.key)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:bg-muted"
          >
            {chevron(isCollapsed)}
            {row.swatch && (
              <span
                aria-hidden
                data-swatch
                className="shrink-0 rounded-sm"
                style={{ width: 8, height: 8, background: row.swatch }}
              />
            )}
            <span
              style={{
                font: '600 12.5px/1.2 var(--sans)',
                color: tokens.fg[1],
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {text}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{text}</TooltipContent>
      </Tooltip>
      <AddToRow row={row} onAddToRow={onAddToRow} />
    </div>
  );
}

function RoadmapKRLaneInternal({
  row,
  isCollapsed,
  isInactiveLane,
  driftedInitiativeIds,
  totalColumnsWidth,
  columns,
  columnWidth,
  onOpenInitiative,
  onAddToRow,
  openInitiativeId,
  isAddTarget,
  toggleLane,
  dragState,
  startDrag,
  workspaceId,
  canEdit,
  onOpenPicker,
  onOpenEdit,
  onHoverInitiative,
  onStartLinking,
  linking,
  onKeyNudge,
  onPickDependency,
  showOwner,
  showProgress,
  keyResultTitles,
  teamColors,
  isDropTarget,
  moveLabel,
  onMoveToRow,
}: RoadmapKRLaneProps) {
  // Only the initiatives left after the roadmap's filters (row.initiatives, not lane.initiatives).
  const datedInitiatives = row.initiatives.filter(
    (init): init is DatedInitiative => Boolean(init.startDate && init.endDate),
  );

  return (
    <div
      data-kr-lane={row.lane ? row.key : undefined}
      data-row-key={row.key}
      // Folded rows are not drop targets (DS17); the drag hook skips them.
      data-row-folded={isCollapsed || undefined}
      style={isDropTarget ? { outline: "1px solid var(--rule)", outlineOffset: -1 } : undefined}
    >
      {/* Row header */}
      <div
        className="flex"
        style={{
          // paper-2 group row (spec 6.8) - was the violet-tinted paceCard.
          background: tokens.bg.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          opacity: isInactiveLane ? 0.65 : 1,
          height: KR_LANE_HEADER_HEIGHT,
        }}
      >
        {row.lane ? (
          <KRHeader row={row} isCollapsed={isCollapsed} toggleLane={toggleLane} onAddToRow={onAddToRow} isAddTarget={isAddTarget} />
        ) : (
          <GroupHeader row={row} isCollapsed={isCollapsed} toggleLane={toggleLane} onAddToRow={onAddToRow} isAddTarget={isAddTarget} />
        )}

        {/* Empty timeline area for KR header */}
        <div style={{ width: `${totalColumnsWidth}px`, position: "relative" }}>
          <div className="flex h-full pointer-events-none">
            {columns.map((col, i) => (
              <div
                key={col.key}
                className="shrink-0 h-full"
                style={{
                  width: `${columnWidth}px`,
                  borderRight: i < columns.length - 1 ? `1px solid ${tokens.border.subtle}` : "none",
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Initiative rows */}
      {!isCollapsed && datedInitiatives.map((init, ii) => {
        const palette = barPaletteFor(init.status);
        const statusLabel = STATUS_LABELS[init.status] ?? init.status;
        const progress = parseFloat(init.progressPercentage) || 0;
        const isDrifted = driftedInitiativeIds.has(init.id);
        // Filter dragState so non-dragged bars receive a stable null reference,
        // letting RoadmapInitiativeBar's React.memo skip their re-renders during drag.
        const barDragState = dragState?.initiativeId === init.id ? dragState : null;

        return (
          <div
            key={init.id}
            onMouseEnter={() => onHoverInitiative(init.id)}
            onMouseLeave={() => onHoverInitiative(null)}
          >
            <RoadmapBarContextMenu
              initiativeId={init.id}
              workspaceId={workspaceId}
              canEdit={canEdit}
              onLinkDependency={() => onOpenPicker(init.id)}
              onAddDependency={() => onStartLinking(init.id, init.title)}
              onEdit={() => onOpenEdit(init.id)}
              onOpenDetail={() => onOpenInitiative(init.id)}
              onMoveToRow={onMoveToRow && !isInitiativeSyncLocked(init) ? () => onMoveToRow(init.id) : undefined}
            >
              {/* Plain anchor div for Radix's ContextMenuTrigger (asChild needs a single
                  DOM node to attach its ref + onContextMenu to - RoadmapInitiativeBar is
                  memo()'d, not forwardRef, so it can't be that anchor directly). The bar's
                  own <button> now owns the accessible name, tab stop, and Enter-to-open
                  keyboard behaviour (G8) - this wrapper carries no ARIA of its own. */}
              <div>
                <RoadmapInitiativeBar
                  initiative={init}
                  palette={palette}
                  statusLabel={statusLabel}
                  progress={progress}
                  isDrifted={isDrifted}
                  totalColumnsWidth={totalColumnsWidth}
                  columns={columns}
                  columnWidth={columnWidth}
                  onOpenInitiative={onOpenInitiative}
                  isOpen={init.id === openInitiativeId}
                  rowIndex={ii}
                  dragState={barDragState}
                  startDrag={startDrag}
                  canEdit={canEdit}
                  linking={linking}
                  onKeyNudge={onKeyNudge}
                  onPickDependency={onPickDependency}
                  showOwner={showOwner}
                  showProgress={showProgress}
                  keyResultTitle={row.lane ? null : (keyResultTitles.get(init.id) ?? null)}
                  teamSwatch={teamColors?.get(init.teamId) ?? null}
                  moveLabel={barDragState ? moveLabel : null}
                />
              </div>
            </RoadmapBarContextMenu>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Memoized lane - paired with per-lane dragState filtering in Roadmap.tsx, only
 * the lane containing the dragged initiative re-renders during a drag.
 */
export const RoadmapKRLane = memo(RoadmapKRLaneInternal);
