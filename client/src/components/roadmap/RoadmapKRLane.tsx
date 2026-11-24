import { memo } from "react";
import { ChevronDown, ChevronRight, Target } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Pill } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { krDetailCopy } from "@/lib/copy/krDetail";
import { krPillTone, barPaletteFor, STATUS_LABELS, KR_STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { LEFT_WIDTH_DESKTOP } from "@/components/roadmap/timeline-math";
import { RoadmapInitiativeBar } from "@/components/roadmap/RoadmapInitiativeBar";
import type { DatedInitiative, RoadmapInitiativeBarProps } from "@/components/roadmap/RoadmapInitiativeBar";
import { RoadmapBarContextMenu } from "@/components/roadmap/RoadmapBarContextMenu";
import type { Column } from "@/components/roadmap/timeline-math";
import type { RoadmapSwimLane } from "@/hooks/use-api";
import type { DragState, DragMode } from "@/hooks/use-drag-timeline";

interface RoadmapKRLaneProps {
  lane: RoadmapSwimLane;
  isCollapsed: boolean;
  isInactiveLane: boolean;
  driftedInitiativeIds: Set<string>;
  totalColumnsWidth: number;
  columns: Column[];
  columnWidth: number;
  setLocation: (path: string) => void;
  toggleLane: (krId: string) => void;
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
}

function RoadmapKRLaneInternal({
  lane,
  isCollapsed,
  isInactiveLane,
  driftedInitiativeIds,
  totalColumnsWidth,
  columns,
  columnWidth,
  setLocation,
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
}: RoadmapKRLaneProps) {
  const kr = lane.keyResult;
  const krProgress = parseFloat(kr.progressPercentage) || 0;
  const krStatusLabel = KR_STATUS_LABELS[kr.status] || kr.status;

  const datedInitiatives = lane.initiatives.filter(
    (init): init is DatedInitiative => Boolean(init.startDate && init.endDate),
  );

  return (
    <div data-kr-lane={kr.id}>
      {/* KR header row */}
      <div
        className="flex"
        style={{
          // paper-2 group row (spec 6.8) - was the violet-tinted paceCard.
          background: tokens.bg.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          opacity: isInactiveLane ? 0.65 : 1,
        }}
      >
        <div
          className="lane-label shrink-0 sticky left-0 z-10 cursor-pointer hover:bg-muted transition-colors"
          onClick={() => toggleLane(kr.id)}
          style={{
            width: `${LEFT_WIDTH_DESKTOP}px`,
            padding: "10px 16px",
            display: "flex",
            alignItems: "center",
            gap: 10,
            borderRight: `1px solid ${tokens.border.subtle}`,
            background: tokens.bg.subtle,
            zIndex: 10,
          }}
        >
          {isCollapsed ? (
            <ChevronRight size={12} style={{ color: tokens.fg.muted, flexShrink: 0 }} />
          ) : (
            <ChevronDown size={12} style={{ color: tokens.fg.muted, flexShrink: 0 }} />
          )}
          <Target size={13} style={{ color: tokens.accent.violetLight, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Tooltip>
              <TooltipTrigger asChild>
                <h2
                  style={{
                    font: '600 12.5px/1.2 Inter, system-ui, sans-serif',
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
              <Pill tone={krPillTone(kr.status)} dot style={{ padding: "2px 7px", font: '500 9.5px/1 Inter' }}>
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
                <div
                  style={{
                    width: `${krProgress}%`,
                    height: "100%",
                    background: tokens.accent.violetLight,
                  }}
                />
              </div>
              <span
                style={{
                  font: '500 10.5px/1 "JetBrains Mono", monospace',
                  color: tokens.accent.violetLight,
                }}
              >
                {kr.baseline != null && kr.currentValue != null
                  ? `${Math.round(krProgress)}%`
                  : krDetailCopy.empty.noBaseline}
              </span>
            </div>
          </div>
        </div>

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
              onOpenDetail={() => setLocation(`/initiatives/${init.id}`)}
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
                  setLocation={setLocation}
                  rowIndex={ii}
                  dragState={barDragState}
                  startDrag={startDrag}
                  canEdit={canEdit}
                  linking={linking}
                  onKeyNudge={onKeyNudge}
                  onPickDependency={onPickDependency}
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
