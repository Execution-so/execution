import { memo, useMemo, useRef, useState, useEffect } from "react";
import { Lock } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import { AssigneeAvatarStack } from "@/components/initiatives/AssigneeAvatarStack";
import { Pill } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { getInitials } from "@/components/roadmap/bar-styling";
import type { BarPalette } from "@/components/roadmap/bar-styling";
import { INITIATIVE_ROW_HEIGHT, LEFT_WIDTH_DESKTOP, computeBarPosition } from "@/components/roadmap/timeline-math";
import type { Column } from "@/components/roadmap/timeline-math";
import type { Initiative } from "@/hooks/use-api";
import { isInitiativeSyncLocked, syncLockedSource } from "@/lib/sync-locked";
import type { DragState, DragMode } from "@/hooks/use-drag-timeline";
import { useUserPreferences, useSetUserPreference } from "@/hooks/use-user-preferences";
import { parseDateOnly } from "@/lib/date-only";
import { cn } from "@/lib/utils";

/** Initiative with guaranteed non-null dates - enforced by RoadmapKRLane's datedInitiatives filter. */
export type DatedInitiative = Initiative & { startDate: string; endDate: string };

/** Width of the hover-revealed resize zones on each edge of the bar (px). */
const RESIZE_ZONE_PX = 8;

/** Pointer movement threshold below which a release is treated as a click, not a drag (px). */
const CLICK_DRAG_THRESHOLD_PX = 6;

/** Cooldown after a contextmenu event during which queueNav is suppressed. Catches the trailing
 *  `click` event browsers fire when the trackpad reports button=0 for a secondary-click gesture. */
const CONTEXTMENU_NAV_COOLDOWN_MS = 500;

export interface RoadmapInitiativeBarProps {
  initiative: DatedInitiative;
  palette: BarPalette;
  statusLabel: string;
  progress: number;
  isDrifted: boolean;
  totalColumnsWidth: number;
  columns: Column[];
  columnWidth: number;
  /** A plain click opens the initiative in the roadmap's side panel. */
  onOpenInitiative: (initiativeId: string) => void;
  /** This initiative is open in the side panel (DS9). */
  isOpen: boolean;
  rowIndex: number;
  /** Filtered upstream - null unless this specific bar is the one being dragged. */
  dragState: DragState | null;
  startDrag: (
    e: React.PointerEvent,
    initiativeId: string,
    mode: DragMode,
    startDate: string,
    endDate: string,
    barLeftPx: number,
  ) => void;
  /** Roadmap edit gate. False: arrow keys do nothing (sync-locked bars refuse them too). */
  canEdit: boolean;
  /** "Add a dependency" is waiting for a bar: Enter or Space picks this one instead of opening the menu. */
  linking: boolean;
  /** Arrow (move) or Shift+arrow (resize) by one column of the view; Roadmap.tsx owns the dates and the save. */
  onKeyNudge: (initiativeId: string, startDate: string, endDate: string, step: 1 | -1, resize: boolean) => void;
  onPickDependency: (initiativeId: string, title: string) => void;
  /** config.card.owner: owner and assignee avatars. */
  showOwner: boolean;
  /** config.card.progress: the faint progress fill on the bar. */
  showProgress: boolean;
  /** The Key Result line under the title (D11); null when the row header already names it. */
  keyResultTitle: string | null;
  /** Team colour mode (D10): an 8px swatch before the title. The bar keeps its status fill. */
  teamSwatch: string | null;
  /** While dragged over another row: the badge names that row in place of the dates (R2). */
  moveLabel: string | null;
}

// Status in words on every label (D10), so status never rests on colour alone.
export const STAMP_TONE: Record<string, string> = {
  in_progress: "stamp-accent",
  blocked: "stamp-drift",
  completed: "stamp-steady",
  cancelled: "stamp-caution",
};

/** Format a YYYY-MM-DD ISO date string as "Jan 15" */
function fmtDate(iso: string): string {
  const d = parseDateOnly(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function RoadmapInitiativeBarInternal({
  initiative: init,
  palette,
  statusLabel,
  progress,
  isDrifted,
  totalColumnsWidth,
  columns,
  columnWidth,
  onOpenInitiative,
  isOpen,
  rowIndex,
  dragState,
  startDrag,
  canEdit,
  linking,
  onKeyNudge,
  onPickDependency,
  showOwner,
  showProgress,
  keyResultTitle,
  teamSwatch,
  moveLabel,
}: RoadmapInitiativeBarProps) {
  const syncLocked = isInitiativeSyncLocked(init);
  const lockSource = syncLockedSource(init);

  // Static (non-drag) bar position - computed here so we can drop the `pos` prop
  // and let React.memo's shallow-equal hold across parent re-renders. Recomputes
  // only when this specific bar's dates or the timeline columns change.
  const pos = useMemo(() => {
    try {
      return computeBarPosition(init.startDate, init.endDate, columns, columnWidth);
    } catch {
      return null;
    }
  }, [init.startDate, init.endDate, columns, columnWidth]);

  // Is this specific bar being dragged right now?
  // dragState is filtered upstream so it's only non-null for the dragged bar.
  const isBeingDragged = Boolean(dragState && dragState.initiativeId === init.id);

  // --- First-time right-click hint ------------------------------------------
  const { data: prefs } = useUserPreferences();
  const setPref = useSetUserPreference();
  const [hovered, setHovered] = useState(false);
  const [hintShownThisSession, setHintShownThisSession] = useState(false);

  // Show the hint when: user hasn't seen it, this bar is hovered, and not sync-locked
  // (sync-locked bars don't support right-click "Link as dependency" anyway).
  const showHint = !prefs?.roadmapRightClickHintSeen && !hintShownThisSession && hovered && !syncLocked;

  // Capture setPref.mutate in a ref so the hint timer effect doesn't need setPref
  // in its deps array. useMutation returns a new object each render, so including
  // it in deps would reset the 5-second timer on every re-render (e.g. drag state
  // propagation from parent), causing the hint to never auto-mark-seen.
  const setPrefMutateRef = useRef(setPref.mutate);
  useEffect(() => {
    setPrefMutateRef.current = setPref.mutate;
  });

  useEffect(() => {
    if (!showHint) return;
    const timer = setTimeout(() => {
      setPrefMutateRef.current({ roadmapRightClickHintSeen: true });
      setHintShownThisSession(true);
    }, 5000);
    return () => clearTimeout(timer);
  }, [showHint]);

  function dismissHint() {
    if (showHint) {
      setPrefMutateRef.current({ roadmapRightClickHintSeen: true });
      setHintShownThisSession(true);
    }
  }

  // Hoist live position computation above the return to avoid IIFE in JSX and
  // duplicate computeBarPosition calls (badge + bar used the same args twice per frame).
  const liveDragPos =
    isBeingDragged && dragState
      ? computeBarPosition(dragState.currentStartDate, dragState.currentEndDate, columns, columnWidth)
      : null;

  const barLeft = liveDragPos ? liveDragPos.leftPx : (pos?.leftPx ?? 0);
  const barWidth = liveDragPos ? liveDragPos.widthPx : (pos?.widthPx ?? 0);

  // Pointer-down coordinates for click-vs-drag detection (both axes per spec).
  const pointerDownCoordsRef = useRef<{ x: number; y: number } | null>(null);

  // Open guard against macOS trackpad configs that emit `button=0` for
  // a secondary-click gesture (recurring quirk: 2026-05-06 right-click bypass,
  // 2026-05-07 even after the e.button===0 gate). Two-layer defense:
  //   (1) Deferred setTimeout(0) so a contextmenu event arriving same tick can cancel.
  //   (2) Cooldown: after contextmenu, suppress all queueNav for CONTEXTMENU_NAV_COOLDOWN_MS,
  //       which catches the trailing `click` event that browsers also fire when the trackpad
  //       reports button=0 (since "primary button clicked" is the click event spec).
  const navTimeoutRef = useRef<number | null>(null);
  const lastContextMenuAtRef = useRef(0);

  useEffect(() => () => {
    if (navTimeoutRef.current !== null) clearTimeout(navTimeoutRef.current);
  }, []);

  // DS9: the open bar comes into view; "nearest" leaves a bar already on screen where it is.
  const barRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isOpen) barRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [isOpen]);

  function queueNav() {
    if (Date.now() - lastContextMenuAtRef.current < CONTEXTMENU_NAV_COOLDOWN_MS) return;
    if (navTimeoutRef.current !== null) clearTimeout(navTimeoutRef.current);
    navTimeoutRef.current = window.setTimeout(() => {
      onOpenInitiative(init.id);
      navTimeoutRef.current = null;
    }, 0);
  }

  function handleContextMenu() {
    lastContextMenuAtRef.current = Date.now();
    if (navTimeoutRef.current !== null) {
      clearTimeout(navTimeoutRef.current);
      navTimeoutRef.current = null;
    }
    // Don't preventDefault - Radix ContextMenuTrigger needs the event.
  }

  /**
   * Handle pointer-down on the main bar body → "move" mode drag.
   * Skipped if the bar is sync-locked.
   * Also dismisses the first-time right-click hint on first interaction.
   */
  function handleBarPointerDown(e: React.PointerEvent) {
    dismissHint();
    // Only left-click (button 0) starts a drag or click-to-open. Right-click
    // (button 2) must fall through to the native contextmenu so RoadmapBarContextMenu
    // can open. Middle-click (button 1) is also ignored.
    if (e.button !== 0) return;
    if (syncLocked || !pos) return;
    e.preventDefault();
    pointerDownCoordsRef.current = { x: e.clientX, y: e.clientY };
    startDrag(e, init.id, "move", init.startDate, init.endDate, pos.leftPx);
  }

  /**
   * Handle pointer-up on the bar: if pointer barely moved in both axes, queue a
   * deferred open in the side panel. The deferral lets a trailing `contextmenu` event cancel
   * us if this was actually a secondary-click gesture misreporting button=0.
   */
  function handleBarPointerUp(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const coords = pointerDownCoordsRef.current;
    pointerDownCoordsRef.current = null;
    if (coords) {
      const dx = Math.abs(e.clientX - coords.x);
      const dy = Math.abs(e.clientY - coords.y);
      if (dx < CLICK_DRAG_THRESHOLD_PX && dy < CLICK_DRAG_THRESHOLD_PX) {
        queueNav();
      }
    }
    // Actual drag commit is handled by the parent's onPointerUp on the timeline area.
  }

  return (
    <TooltipProvider>
      <Tooltip open={showHint}>
        <TooltipTrigger asChild>
    <div
      className="flex"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onContextMenu={handleContextMenu}
      style={{
        borderBottom: `1px solid ${tokens.border.subtle}`,
        height: INITIATIVE_ROW_HEIGHT,
        background: rowIndex % 2 === 1 ? tokens.bg.subtle : "transparent",
      }}
    >
      {/* Left info col */}
      <div
        data-testid={`roadmap-label-${init.id}`}
        className="lane-label shrink-0 sticky left-0 z-10 cursor-pointer hover:bg-muted transition-colors"
        onClick={() => queueNav()}
        style={{
          width: `${LEFT_WIDTH_DESKTOP}px`,
          padding: "6px 16px 6px 44px",
          display: "flex",
          alignItems: "center",
          gap: 8,
          background: tokens.bg.subtle,
          borderRight: `1px solid ${tokens.border.subtle}`,
          zIndex: 10,
        }}
      >
        <span
          style={{
            width: 2,
            height: 18,
            background: palette.rail,
            borderRadius: 1,
            flexShrink: 0,
          }}
        />
        {showOwner && (init.ownerAvatarUrl || init.ownerName) && (
          <Avatar className="h-5 w-5 shrink-0 border border-border">
            <AvatarImage src={init.ownerAvatarUrl ?? undefined} alt={init.ownerName ?? ""} />
            <AvatarFallback className="text-[8px] bg-muted text-muted-foreground">
              {getInitials(init.ownerName)}
            </AvatarFallback>
          </Avatar>
        )}
        {showOwner && init.assignees && init.assignees.length > 0 && (
          <AssigneeAvatarStack assignees={init.assignees} size="xs" max={2} />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              font: '500 12px/1.2 var(--sans)',
              color: tokens.fg[2],
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {teamSwatch && (
              <span
                aria-hidden
                data-testid={`roadmap-team-swatch-${init.id}`}
                className="shrink-0 rounded-sm"
                style={{ width: 8, height: 8, background: teamSwatch }}
              />
            )}
            <span
              style={{
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {init.title}
            </span>
            {isDrifted && (
              <Pill tone="red" dot={false} style={{ padding: "1px 5px", font: '600 8.5px/1 var(--mono)' }}>
                {roadmapCopy.bars.drift}
              </Pill>
            )}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginTop: 3,
              font: '400 10.5px/1 var(--sans)',
              color: tokens.fg[4],
            }}
          >
            <span className={cn("stamp", STAMP_TONE[init.status] ?? "stamp-quiet")} style={{ padding: "2px 6px", fontSize: 9 }}>
              {statusLabel}
            </span>
            <span>
              {fmtDate(init.startDate)}
              {" - "}
              {fmtDate(init.endDate)}
            </span>
          </div>
          {keyResultTitle && (
            <div
              style={{
                marginTop: 3,
                font: '400 10.5px/1.2 var(--sans)',
                color: tokens.fg[3],
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {keyResultTitle}
            </div>
          )}
        </div>

        {/* Sync-lock icon in the left info column */}
        {syncLocked && lockSource && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span style={{ color: tokens.fg.muted, flexShrink: 0 }}>
                <Lock size={11} />
              </span>
            </TooltipTrigger>
            <TooltipContent side="top">
              {`Dates synced from ${lockSource} - edit in source.`}
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      {/* Timeline area */}
      <div className="relative" style={{ width: `${totalColumnsWidth}px`, minHeight: 46 }}>
        {/* Vertical gridlines */}
        <div className="absolute inset-0 flex pointer-events-none">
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

        {/* Bar */}
        {pos && (
          <div className="absolute inset-0 flex items-center px-2">
            {/* Ghost outline of ORIGINAL (server) position while dragging.
                Uses pos (static) - NOT barLeft/barWidth - so the ghost stays put. */}
            {isBeingDragged && (
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: 11,
                  left: pos.leftPx,
                  width: pos.widthPx,
                  height: 24,
                  borderRadius: 8,
                  border: `1px dashed ${tokens.border.strong}`,
                  background: tokens.bg.subtle,
                  pointerEvents: "none",
                  zIndex: 0,
                }}
              />
            )}

            {/* Live bar - barLeft/barWidth come from the hoisted liveDragPos computation.
                A real <button> (G8): pointer drag/resize handlers stay on it (fine on a
                button), and Enter or Space dispatches a synthetic contextmenu event so the same
                Radix ContextMenuTrigger that opens on right-click opens here too - the
                same technique the KR lane used for Shift+F10 before this bar was a real
                control. Left/Right move the bar a column, Shift resizes the end; while
                "Add a dependency" waits, Enter/Space picks this bar instead. */}
            <button
              ref={barRef}
              type="button"
              data-testid={`roadmap-bar-${init.id}`}
              className="gantt-bar"
              aria-current={isOpen ? "true" : undefined}
              aria-label={`${init.title}, ${fmtDate(init.startDate)} to ${fmtDate(init.endDate)}, ${statusLabel}`}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  // Alt+Left is browser Back; a pointer drag in flight owns the bar.
                  if (e.altKey || e.ctrlKey || e.metaKey) return;
                  if (!canEdit || syncLocked || (dragState && !dragState.keyboard)) return;
                  e.preventDefault();
                  onKeyNudge(init.id, init.startDate, init.endDate, e.key === "ArrowRight" ? 1 : -1, e.shiftKey);
                  return;
                }
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                if (linking) {
                  onPickDependency(init.id, init.title);
                  return;
                }
                const target = e.currentTarget;
                const rect = target.getBoundingClientRect();
                target.dispatchEvent(
                  new MouseEvent("contextmenu", {
                    bubbles: true,
                    cancelable: true,
                    clientX: rect.left + rect.width / 2,
                    clientY: rect.top + rect.height / 2,
                  }),
                );
              }}
              style={{
                position: "absolute",
                top: 11,
                left: barLeft,
                width: barWidth,
                height: 24,
                borderRadius: 8,
                background: isBeingDragged
                  ? palette.bg.replace(/,\s*[\d.]+\)\s*$/, ", 0.85)")
                  : palette.bg,
                border: `1px solid ${isBeingDragged ? tokens.accent.violetLight : palette.border}`,
                boxShadow: isBeingDragged
                  ? `0 4px 16px ${tokens.accent.violet}59, ${palette.shadow}`
                  : palette.shadow,
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "0 9px",
                overflow: "hidden",
                cursor: syncLocked ? "default" : isBeingDragged ? "grabbing" : "grab",
                transition: isBeingDragged ? "none" : "transform 120ms ease",
                zIndex: isBeingDragged ? 20 : 1,
                touchAction: "none",
                userSelect: "none",
                // DS9: an outline all round, never a left border.
                outline: isOpen ? "2px solid var(--ed-accent)" : undefined,
                outlineOffset: isOpen ? 2 : undefined,
              }}
              onPointerDown={handleBarPointerDown}
              onPointerUp={handleBarPointerUp}
            >
              {/* Progress fill (faint), under content */}
              {showProgress && (
              <div
                data-testid={`roadmap-bar-progress-${init.id}`}
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${progress}%`,
                  background: `${tokens.fg[1]}1A`,
                  pointerEvents: "none",
                }}
              />
              )}

              {/* Resize handle - left edge */}
              {!syncLocked && barWidth >= 24 && (
                <div
                  aria-hidden="true"
                  data-testid={`roadmap-resize-left-${init.id}`}
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: RESIZE_ZONE_PX,
                    cursor: "ew-resize",
                    zIndex: 2,
                    // Visually revealed on bar hover via CSS group; invisible by default.
                    background: "transparent",
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    startDrag(
                      e,
                      init.id,
                      "resize-left",
                      init.startDate,
                      init.endDate,
                      pos.leftPx,
                    );
                  }}
                />
              )}

              {/* Resize handle - right edge */}
              {!syncLocked && barWidth >= 24 && (
                <div
                  aria-hidden="true"
                  data-testid={`roadmap-resize-right-${init.id}`}
                  style={{
                    position: "absolute",
                    right: 0,
                    top: 0,
                    bottom: 0,
                    width: RESIZE_ZONE_PX,
                    cursor: "ew-resize",
                    zIndex: 2,
                    background: "transparent",
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    startDrag(
                      e,
                      init.id,
                      "resize-right",
                      init.startDate,
                      init.endDate,
                      pos.leftPx,
                    );
                  }}
                />
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    style={{
                      font: '500 11px/1 var(--sans)',
                      color: palette.fg,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      flex: 1,
                      position: "relative",
                      zIndex: 1,
                    }}
                  >
                    {init.title}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">
                  <p className="font-medium">{init.title}</p>
                  <p className="text-muted-foreground mt-1">{statusLabel} · {Math.round(progress)}%</p>
                </TooltipContent>
              </Tooltip>

              {showOwner && barWidth >= 60 && init.ownerName && (
                <Avatar className="h-5 w-5 shrink-0 border border-border" style={{ position: "relative", zIndex: 1 }}>
                  <AvatarImage src={init.ownerAvatarUrl ?? undefined} alt={init.ownerName} />
                  <AvatarFallback className="text-[8px] bg-muted text-muted-foreground">
                    {getInitials(init.ownerName)}
                  </AvatarFallback>
                </Avatar>
              )}

              {showOwner && barWidth >= 120 && init.assignees && init.assignees.length > 0 && (
                <AssigneeAvatarStack
                  assignees={init.assignees}
                  size="xs"
                  max={2}
                  className="relative z-10"
                />
              )}

              {isDrifted && barWidth >= 80 && (
                <span
                  data-testid={`roadmap-bar-drift-${init.id}`}
                  style={{
                    font: '600 8.5px/1 var(--mono)',
                    padding: "1px 5px",
                    borderRadius: 999,
                    background: `${tokens.status.error}33`,
                    color: tokens.status.errorLight,
                    border: `1px solid ${tokens.status.error}66`,
                    position: "relative",
                    zIndex: 1,
                  }}
                >
                  {roadmapCopy.bars.drift}
                </span>
              )}

              {/* Sync-lock icon on the bar (when wide enough) */}
              {syncLocked && barWidth >= 32 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span style={{ color: palette.fg, opacity: 0.6, flexShrink: 0, position: "relative", zIndex: 1 }}>
                      <Lock size={10} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {lockSource
                      ? `Dates synced from ${lockSource} - edit in source.`
                      : "Dates are synced from an external integration."}
                  </TooltipContent>
                </Tooltip>
              )}
            </button>

            {/* Live date badge above the bar during drag - uses hoisted barLeft */}
            {isBeingDragged && dragState && (
              <div
                // Arrow-key moves and the target row are announced once by Roadmap.tsx's live region.
                aria-live={dragState.keyboard || moveLabel ? undefined : "polite"}
                data-testid="roadmap-drag-date-badge"
                style={{
                  position: "absolute",
                  top: -1,
                  left: barLeft,
                  transform: "translateY(-100%)",
                  background: tokens.bg.elevated,
                  border: `1px solid ${tokens.accent.violet}`,
                  borderRadius: 6,
                  padding: "3px 8px",
                  font: '600 10px/1.2 var(--mono)',
                  color: tokens.accent.violetLight,
                  whiteSpace: "nowrap",
                  pointerEvents: "none",
                  zIndex: 30,
                  boxShadow: `0 2px 8px ${tokens.accent.violet}40`,
                }}
              >
                {moveLabel ?? `${fmtDate(dragState.currentStartDate)} → ${fmtDate(dragState.currentEndDate)}`}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          Right-click for dependencies and more
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Memoized bar - default shallow-equal works because:
 * - `palette` returns stable refs from a constant table (see bar-styling.ts).
 * - `dragState` is filtered upstream by RoadmapKRLane to only the dragged bar;
 *   non-dragged bars get a stable `null`.
 * - `columns`, `columnWidth`, `onOpenInitiative`, `startDrag` are referentially
 *   stable across renders.
 */
export const RoadmapInitiativeBar = memo(RoadmapInitiativeBarInternal);
