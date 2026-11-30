import { useRef, type MouseEvent } from "react";
import { Link } from "wouter";
import { MoveRight } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { STATUS_LABELS, getInitials } from "@/components/roadmap/bar-styling";
import { STAMP_TONE } from "@/components/roadmap/RoadmapInitiativeBar";
import { isOverdue, type InitiativeStatus, type NnlColumn } from "@/components/roadmap/board-columns";
import type { RoadmapSwimLane } from "@/hooks/use-api";
import type { RoadmapConfig } from "@shared/roadmaps";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { parseDateOnly } from "@/lib/date-only";
import { isInitiativeSyncLocked, syncLockedSource } from "@/lib/sync-locked";
import { cn } from "@/lib/utils";

/** keyResultId is the lane's Key Result: roadmap-data sends no keyResultIds. */
export type BoardInitiative = RoadmapSwimLane["initiatives"][number] & { keyResultId: string; keyResultTitle: string | null };
export type BoardColumn = InitiativeStatus | NnlColumn;

const copy = roadmapCopy.board;

/** "2026-06-27" -> "Jun 27" on the viewer's calendar. */
export function fmtDay(iso: string, withYear = false): string {
  return parseDateOnly(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
}

/** A start and end date, with years when they differ, so a move across New Year never reads "Nov 27 to Jan 3". */
export function fmtDays(start: string, end: string): [string, string] {
  const withYear = start.slice(0, 4) !== end.slice(0, 4);
  return [fmtDay(start, withYear), fmtDay(end, withYear)];
}

export function RoadmapBoardCard({
  initiative: i,
  column,
  showStatus,
  card,
  swatch,
  drifted,
  canEdit,
  today,
  targets,
  moved,
  dragging,
  onMove,
  onDragStart,
  onDragEnd,
  onOpen,
  isOpen = false,
}: {
  initiative: BoardInitiative;
  column: BoardColumn;
  /** Now, Next, Later only: on Kanban the column already says the status. */
  showStatus: boolean;
  card: RoadmapConfig["card"];
  swatch: string | undefined;
  drifted: boolean;
  canEdit: boolean;
  today: string;
  /** The Move to menu items: every other column that takes a drop, already labelled. */
  targets: { column: BoardColumn; label: string }[];
  moved: boolean;
  dragging: boolean;
  onMove: (to: BoardColumn) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  /** A plain click opens the card in the roadmap's side panel; Link keeps modified clicks (new tab). */
  onOpen?: (initiativeId: string) => void;
  /** Open in the side panel (DS9). */
  isOpen?: boolean;
}) {
  const synced = isInitiativeSyncLocked(i);
  const source = syncLockedSource(i) ?? i.externalIntegrationType;
  const hasMenu = canEdit && column !== "done";
  const movable = hasMenu && !synced;
  // Set only when a move is chosen, so Escape and outside clicks keep Radix's focus return.
  const movedRef = useRef(false);
  const href = `/initiatives/${i.id}`;
  const pct = Math.min(100, Math.max(0, Number(i.progressPercentage) || 0));
  const dated = Boolean(i.startDate && i.endDate);
  const overdue = showStatus && dated && isOverdue({ status: i.status, endDate: i.endDate! }, today);
  const owner = card.owner && (i.ownerAvatarUrl || i.ownerName);
  const hasTags = showStatus || overdue || drifted || synced;

  return (
    <article
      className={cn("card relative isolate flex flex-col gap-1.5 p-3", dragging && "opacity-50", moved && "board-moved")}
      // DS9: an outline all round, never a left border.
      style={isOpen ? { outline: "2px solid var(--ed-accent)", outlineOffset: 2 } : undefined}
      draggable={movable}
      onDragStart={
        movable
          ? (e) => {
              // Firefox starts a drag only once data is set.
              e.dataTransfer.setData("text/plain", i.id);
              e.dataTransfer.effectAllowed = "move";
              onDragStart();
            }
          : undefined
      }
      onDragEnd={onDragEnd}
    >
      <div className="flex items-start gap-2">
        {swatch && (
          <span
            aria-hidden
            data-testid="board-team-swatch"
            className="mt-1.5 shrink-0 rounded-sm"
            style={{ width: 8, height: 8, background: swatch }}
          />
        )}
        {/* Wouter's Link calls onClick only for a plain left click, and skips navigating once it is prevented. */}
        <Link
          asChild
          href={href}
          onClick={
            onOpen
              ? (e: MouseEvent) => {
                  e.preventDefault();
                  onOpen(i.id);
                }
              : undefined
          }
        >
          <a href={href} draggable={false} data-open-initiative={i.id} aria-current={isOpen ? "true" : undefined} className="min-w-0 flex-1 font-medium text-(--ink-1) line-clamp-2 after:absolute after:inset-0">
            {i.title}
          </a>
        </Link>
        {hasMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-move-to={i.id}
                aria-label={copy.moveToNamed(i.title)}
                className="btn btn-line btn-sm relative z-10 shrink-0 pointer-coarse:min-w-11"
              >
                <MoveRight className="h-4 w-4" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(e) => {
                if (movedRef.current) e.preventDefault();
                movedRef.current = false;
              }}
            >
              {synced && <DropdownMenuLabel className="caption font-normal">{copy.synced(source ?? "")}</DropdownMenuLabel>}
              {targets.map((t) => (
                <DropdownMenuItem
                  key={t.column}
                  disabled={synced}
                  onSelect={() => {
                    movedRef.current = true;
                    onMove(t.column);
                  }}
                >
                  {t.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {i.keyResultTitle && (
        <span className="caption truncate" title={i.keyResultTitle}>
          {i.keyResultTitle}
        </span>
      )}
      {card.progress && (
        <span className="bar mt-1 block">
          <i style={{ width: `${pct}%` }} />
        </span>
      )}
      {(dated || owner) && (
        <div className="mono caption flex items-center justify-between gap-2">
          <span>{dated && copy.dates(...fmtDays(i.startDate!, i.endDate!))}</span>
          {owner && (
            <Avatar className="h-5 w-5 shrink-0 border border-border">
              <AvatarImage src={i.ownerAvatarUrl ?? undefined} alt={i.ownerName ?? ""} />
              <AvatarFallback className="text-[8px] bg-muted text-muted-foreground">{getInitials(i.ownerName)}</AvatarFallback>
            </Avatar>
          )}
        </div>
      )}
      {hasTags && (
        <div className="flex flex-wrap gap-1.5">
          {showStatus && <span className={cn("stamp", STAMP_TONE[i.status] ?? "stamp-quiet")}>{STATUS_LABELS[i.status] ?? i.status}</span>}
          {overdue && <span className="stamp stamp-caution">{copy.overdue}</span>}
          {drifted && <span className="stamp stamp-drift">{roadmapCopy.bars.drift}</span>}
          {synced && source && <span className="stamp stamp-quiet">{source}</span>}
        </div>
      )}
    </article>
  );
}
