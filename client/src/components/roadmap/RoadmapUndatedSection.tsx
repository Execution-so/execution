import { useState } from "react";
import { GripVertical, CalendarDays } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Calendar } from "@/components/ui/calendar";
import { Pill } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import { barPaletteFor, STATUS_LABELS, getInitials } from "@/components/roadmap/bar-styling";
import { LEFT_WIDTH_DESKTOP } from "@/components/roadmap/timeline-math";
import { isInitiativeSyncLocked, syncLockedSource } from "@/lib/sync-locked";
import { toDateOnly } from "@/lib/date-only";
import type { Initiative } from "@/hooks/use-api";
import type { DateRange } from "react-day-picker";

/** Default duration (in days) applied when scheduling an undated initiative. */
export const UNDATED_DEFAULT_DURATION_DAYS = 14;

/** Format a Date as "Jan 15" for display. */
function fmtShort(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface RoadmapUndatedSectionProps {
  undatedInitiatives: Initiative[];
  setLocation: (path: string) => void;
  /** Set of KR IDs currently visible (from the active lane set). If a row's
   *  keyResultIds have NO overlap with this set, the drag grip is disabled. */
  visibleKrIds: Set<string>;
  /** Whether the current user has edit rights on the workspace / team. */
  canEdit: boolean;
  /** Called when the user clicks Save in the Schedule popover or drops
   *  a drag. The parent owns the mutation so rollback stays in one place. */
  onSchedule: (initiativeId: string, startDate: string, endDate: string) => void;
  /** While the shared mutation is pending, buttons show a loading state. */
  isScheduling: boolean;
  /** Called when the user starts a drag-from-tray gesture. */
  onScheduleDragStart: (initiativeId: string, krId: string, clientX: number) => void;
}

export function RoadmapUndatedSection({
  undatedInitiatives,
  setLocation,
  visibleKrIds,
  canEdit,
  onSchedule,
  isScheduling,
  onScheduleDragStart,
}: RoadmapUndatedSectionProps) {
  if (undatedInitiatives.length === 0) return null;

  return (
    <>
      <div
        style={{
          borderTop: `1px solid ${tokens.border.subtle}`,
          padding: "12px 24px",
          background: tokens.bg.subtle,
        }}
      >
        <span
          style={{
            font: '600 10.5px/1 "JetBrains Mono", monospace',
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: tokens.fg[4],
          }}
        >
          No Dates Assigned ({undatedInitiatives.length})
        </span>
      </div>
      <div className="divide-y" style={{ borderColor: tokens.border.subtle }}>
        {undatedInitiatives.map((init) => (
          <UndatedInitiativeRow
            key={init.id}
            initiative={init}
            visibleKrIds={visibleKrIds}
            canEdit={canEdit}
            onSchedule={onSchedule}
            isScheduling={isScheduling}
            onScheduleDragStart={onScheduleDragStart}
            setLocation={setLocation}
          />
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

interface UndatedInitiativeRowProps {
  initiative: Initiative;
  visibleKrIds: Set<string>;
  canEdit: boolean;
  onSchedule: (initiativeId: string, startDate: string, endDate: string) => void;
  isScheduling: boolean;
  onScheduleDragStart: (initiativeId: string, krId: string, clientX: number) => void;
  setLocation: (path: string) => void;
}

function UndatedInitiativeRow({
  initiative: init,
  visibleKrIds,
  canEdit,
  onSchedule,
  isScheduling,
  onScheduleDragStart,
  setLocation,
}: UndatedInitiativeRowProps) {
  const palette = barPaletteFor(init.status);
  const statusLabel = STATUS_LABELS[init.status] ?? init.status;
  const progress = parseFloat(init.progressPercentage) || 0;

  const syncLocked = isInitiativeSyncLocked(init);
  const lockSource = syncLockedSource(init);

  const keyResultIds = init.keyResultIds ?? [];
  const primaryKrId = keyResultIds[0] ?? null;

  // Grip is disabled when:
  //  - sync-locked (dates controlled by integration)
  //  - no edit permission
  //  - no KR linked (no destination lane)
  //  - none of linked KRs are in the visible lane set
  const krFilteredOut =
    keyResultIds.length > 0 &&
    !keyResultIds.some((krId) => visibleKrIds.has(krId));

  const gripDisabled =
    syncLocked ||
    !canEdit ||
    keyResultIds.length === 0 ||
    krFilteredOut;

  // Popover open state (per row)
  const [popoverOpen, setPopoverOpen] = useState(false);

  // Default range: today → today + UNDATED_DEFAULT_DURATION_DAYS
  const defaultFrom = new Date();
  const defaultTo = new Date();
  defaultTo.setDate(defaultTo.getDate() + UNDATED_DEFAULT_DURATION_DAYS);

  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: defaultFrom,
    to: defaultTo,
  });

  function handleSave() {
    if (!dateRange?.from || !dateRange?.to) return;
    onSchedule(init.id, toDateOnly(dateRange.from), toDateOnly(dateRange.to));
    setPopoverOpen(false);
  }

  function handleOpenChange(open: boolean) {
    if (open) {
      // Reset to default range each time the popover opens
      setDateRange({ from: defaultFrom, to: new Date(defaultTo) });
    }
    setPopoverOpen(open);
  }

  // Determine grip tooltip message
  let gripTooltip: string | null = null;
  if (syncLocked && lockSource) {
    gripTooltip = `Dates synced from ${lockSource} - edit in source.`;
  } else if (krFilteredOut) {
    gripTooltip = "Clear status filter to schedule on the timeline.";
  } else if (keyResultIds.length === 0) {
    gripTooltip = "Link a Key Result to enable drag scheduling.";
  }

  return (
    <div
      className="flex group"
      style={{
        minHeight: 56,
        transition: "background 120ms ease",
      }}
    >
      {/* Left info col */}
      <div
        className="shrink-0 sticky left-0 z-10"
        style={{
          width: `${LEFT_WIDTH_DESKTOP}px`,
          padding: 16,
          paddingLeft: 8,
          borderRight: `1px solid ${tokens.border.subtle}`,
          background: tokens.bg.subtle,
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        {/* Drag grip handle */}
        <GripHandle
          disabled={gripDisabled}
          tooltip={gripTooltip}
          onPointerDown={(e) => {
            // Left button only: a right-click press+release used to commit a
            // schedule at the far left (H18, code review 2026-07-07).
            if (e.button !== 0 || gripDisabled || !primaryKrId) return;
            e.preventDefault();
            e.stopPropagation();
            onScheduleDragStart(init.id, primaryKrId, e.clientX);
          }}
        />

        <div
          style={{
            width: 2,
            height: 18,
            background: palette.rail,
            borderRadius: 1,
            flexShrink: 0,
          }}
        />
        {(init.ownerAvatarUrl || init.ownerName) && (
          <Avatar className="h-5 w-5 shrink-0 border border-border">
            <AvatarImage src={init.ownerAvatarUrl ?? undefined} alt={init.ownerName ?? ""} />
            <AvatarFallback className="text-[8px] bg-muted text-muted-foreground">
              {getInitials(init.ownerName)}
            </AvatarFallback>
          </Avatar>
        )}
        <div
          style={{ flex: 1, minWidth: 0, cursor: "pointer" }}
          onClick={() => setLocation(`/initiatives/${init.id}`)}
        >
          <h3
            style={{
              font: '500 13px/1.2 Inter, system-ui, sans-serif',
              color: tokens.fg[1],
              margin: 0,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {init.title}
          </h3>
          <div style={{ marginTop: 4 }}>
            <Pill
              tone={
                init.status === "in_progress"
                  ? "violet"
                  : init.status === "blocked"
                    ? "red"
                    : init.status === "completed"
                      ? "green"
                      : "neutral"
              }
              dot
              style={{ padding: "2px 6px", font: '500 9.5px/1 Inter' }}
            >
              {statusLabel}
            </Pill>
          </div>
        </div>
      </div>

      {/* Right area: progress bar + Schedule button */}
      <div className="flex-1 flex items-center" style={{ padding: "0 24px" }}>
        <div className="flex items-center gap-3 w-full max-w-xs">
          <div
            style={{
              flex: 1,
              height: 4,
              background: tokens.border.subtle,
              borderRadius: 999,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${progress}%`,
                height: "100%",
                background: palette.rail,
              }}
            />
          </div>
          <span
            style={{
              font: '500 11px/1 "JetBrains Mono", monospace',
              color: tokens.fg[4],
              width: 32,
              textAlign: "right",
            }}
          >
            {Math.round(progress)}%
          </span>
        </div>

        {/* Schedule button + popover */}
        <div style={{ marginLeft: 24 }}>
          <ScheduleButton
            initiativeId={init.id}
            syncLocked={syncLocked}
            lockSource={lockSource}
            canEdit={canEdit}
            isScheduling={isScheduling}
            popoverOpen={popoverOpen}
            onOpenChange={handleOpenChange}
            dateRange={dateRange}
            onDateRangeChange={setDateRange}
            onSave={handleSave}
          />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GripHandle sub-component
// ---------------------------------------------------------------------------

interface GripHandleProps {
  disabled: boolean;
  tooltip: string | null;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}

function GripHandle({ disabled, tooltip, onPointerDown }: GripHandleProps) {
  const handle = (
    // `data-disabled` instead of `aria-disabled`: this is a generic <div> with
    // no role, and aria-disabled is only valid on elements that support a
    // "disabled" state (buttons, inputs, etc.). data-disabled keeps the test
    // hook + styling hook intact without violating ARIA.
    <div
      data-testid="schedule-drag-grip"
      data-disabled={disabled || undefined}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: 20,
        height: 24,
        flexShrink: 0,
        borderRadius: 4,
        color: disabled ? tokens.fg.muted : tokens.fg[3],
        cursor: disabled ? "default" : "grab",
        opacity: disabled ? 0.35 : 0.75,
        transition: "opacity 120ms ease, color 120ms ease",
      }}
      onPointerDown={disabled ? undefined : onPointerDown}
    >
      <GripVertical size={14} />
    </div>
  );

  if (!disabled || !tooltip) return handle;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{handle}</TooltipTrigger>
      <TooltipContent side="top">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

// ---------------------------------------------------------------------------
// ScheduleButton + Popover sub-component
// ---------------------------------------------------------------------------

interface ScheduleButtonProps {
  initiativeId: string;
  syncLocked: boolean;
  lockSource: "Linear" | "Jira" | "ClickUp" | null;
  canEdit: boolean;
  isScheduling: boolean;
  popoverOpen: boolean;
  onOpenChange: (open: boolean) => void;
  dateRange: DateRange | undefined;
  onDateRangeChange: (range: DateRange | undefined) => void;
  onSave: () => void;
}

function ScheduleButton({
  syncLocked,
  lockSource,
  canEdit,
  isScheduling,
  popoverOpen,
  onOpenChange,
  dateRange,
  onDateRangeChange,
  onSave,
}: ScheduleButtonProps) {
  const isDisabled = syncLocked || !canEdit;

  const buttonEl = (
    <button
      type="button"
      data-testid="schedule-button"
      disabled={isDisabled}
      aria-disabled={isDisabled}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "5px 10px",
        borderRadius: 7,
        background: tokens.bg.elevated,
        border: `1px solid ${tokens.border.default}`,
        font: '500 11.5px/1 Inter, system-ui, sans-serif',
        color: isDisabled ? tokens.fg[4] : tokens.fg[3],
        cursor: isDisabled ? "default" : "pointer",
        opacity: isDisabled ? 0.55 : 1,
        transition: "opacity 120ms ease, background 120ms ease",
        flexShrink: 0,
      }}
    >
      <CalendarDays size={12} style={{ color: isDisabled ? tokens.fg[4] : tokens.accent.violetLight }} />
      Schedule…
    </button>
  );

  if (isDisabled) {
    const tooltipText = syncLocked && lockSource
      ? `Dates synced from ${lockSource} - edit in source.`
      : !canEdit
        ? "Read-only"
        : null;

    if (tooltipText) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span style={{ display: "inline-flex" }}>{buttonEl}</span>
          </TooltipTrigger>
          <TooltipContent side="top">{tooltipText}</TooltipContent>
        </Tooltip>
      );
    }
    return buttonEl;
  }

  const canSave = Boolean(dateRange?.from && dateRange?.to);

  return (
    <Popover open={popoverOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{buttonEl}</PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        style={{
          background: tokens.bg.elevated,
          borderColor: tokens.border.default,
          borderRadius: 10,
          padding: 0,
          width: "auto",
        }}
      >
        <div style={{ padding: "12px 12px 0 12px" }}>
          <span
            style={{
              font: '600 10.5px/1 "JetBrains Mono", monospace',
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: tokens.fg[4],
            }}
          >
            Set date range
          </span>
          {dateRange?.from && dateRange?.to && (
            <span
              style={{
                marginLeft: 10,
                font: '500 11px/1 Inter, system-ui, sans-serif',
                color: tokens.accent.violetLight,
              }}
            >
              {fmtShort(dateRange.from)} → {fmtShort(dateRange.to)}
            </span>
          )}
        </div>

        <Calendar
          mode="range"
          selected={dateRange}
          onSelect={onDateRangeChange}
          initialFocus
        />

        <div
          style={{
            padding: "10px 12px 12px 12px",
            borderTop: `1px solid ${tokens.border.subtle}`,
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
          }}
        >
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              background: "transparent",
              border: `1px solid ${tokens.border.default}`,
              font: '500 12px/1 Inter, system-ui, sans-serif',
              color: tokens.fg[3],
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSave || isScheduling}
            onClick={onSave}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              background: canSave && !isScheduling
                ? tokens.accent.violet
                : tokens.status.tonalBorder.violet,
              border: `1px solid ${tokens.accent.violet}`,
              font: '600 12px/1 Inter, system-ui, sans-serif',
              color: canSave && !isScheduling ? tokens.bg.canvas : tokens.fg.muted,
              cursor: canSave && !isScheduling ? "pointer" : "default",
              transition: "background 120ms ease",
            }}
          >
            {isScheduling ? "Saving…" : "Save"}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
