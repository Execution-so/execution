import { useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  cardOrder,
  kanbanColumns,
  nnlColumnOf,
  nnlColumns,
  nnlDropDates,
  todayLocal,
  type InitiativeStatus,
  type NnlColumn,
} from "@/components/roadmap/board-columns";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import {
  RoadmapBoardCard,
  fmtDays,
  type BoardColumn,
  type BoardInitiative,
} from "@/components/roadmap/RoadmapBoardCard";
import { useRoadmapInitiativeMove, type Initiative, type RoadmapMovePayload } from "@/hooks/use-api";
import type { RoadmapConfig } from "@shared/roadmaps";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { isInitiativeSyncLocked } from "@/lib/sync-locked";
import { cn } from "@/lib/utils";
import { sendUndo, undoPayload } from "@/components/roadmap/row-actions";
import type { InitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";

export type { BoardInitiative } from "@/components/roadmap/RoadmapBoardCard";

type ViewType = "kanban" | "now_next_later";
type Dated = BoardInitiative & { startDate: string; endDate: string };
type Pending = { id: string; column: BoardColumn };

const copy = roadmapCopy.board;
const BOARD_GRID = "grid grid-cols-1 sm:grid-cols-none sm:grid-flow-col sm:auto-cols-[minmax(240px,1fr)] gap-4";
const failed = () => toast.error(roadmapCopy.list.failed);
const isDated = (i: BoardInitiative): i is Dated => Boolean(i.startDate && i.endDate);
const orderable = (i: BoardInitiative) => ({ title: i.title, startDate: i.startDate ?? "", endDate: i.endDate ?? "" });

export function RoadmapBoard({
  viewType,
  initiatives,
  statuses,
  card,
  teamColor,
  driftIds,
  canEdit,
  workspaceId,
  teamId,
  today = todayLocal(),
  onOpenInitiative,
  openInitiativeId = null,
  saveQueue,
}: {
  viewType: ViewType;
  /** Already filtered by the roadmap's config. */
  initiatives: BoardInitiative[];
  /** Raw from the config: absent means the view's default columns. */
  statuses: RoadmapConfig["filters"]["statuses"];
  card: RoadmapConfig["card"];
  /** Null when the roadmap colours by status. */
  teamColor: ((teamId: string) => string | undefined) | null;
  driftIds: Set<string>;
  canEdit: boolean;
  workspaceId: string;
  /** The roadmap-data cache key's team, as the timeline passes it. */
  teamId: string | null;
  /** Tests pass a fixed date. */
  today?: string;
  /** A plain card click opens the initiative in the roadmap's side panel. */
  onOpenInitiative?: (initiativeId: string) => void;
  /** The initiative open in the side panel, for its card's marker (DS9). */
  openInitiativeId?: string | null;
  /** The page's save queue: Undo runs in it, after any panel save for the card (DS7, E1). */
  saveQueue: Pick<InitiativeSaveQueue, "enqueue">;
}) {
  const kanban = viewType === "kanban";
  const columns: BoardColumn[] = kanban ? kanbanColumns(statuses) : nnlColumns(statuses);
  const droppable = columns.filter((c) => c !== "done");
  // Now, Next, Later places by start date, so an undated initiative has no column there.
  const cards = kanban ? initiatives : initiatives.filter(isDated);
  const columnOf = (i: BoardInitiative): BoardColumn =>
    kanban ? (i.status as InitiativeStatus) : nnlColumnOf(i as Dated, today);
  const columnName = (c: BoardColumn) =>
    kanban ? STATUS_LABELS[c] : copy.columns[c as keyof typeof copy.columns];

  const move = useRoadmapInitiativeMove(workspaceId, teamId);
  const uid = useId();
  const boardRef = useRef<HTMLDivElement>(null);
  // Browsers hide getData during dragover, so the dragged card lives in state.
  const [drag, setDrag] = useState<{ id: string; from: BoardColumn } | null>(null);
  const [movedId, setMovedId] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<Pending | null>(null);
  // The latest menu move; a failed older move must not pull focus away from a newer one.
  const lastMenuMove = useRef(0);

  // The card remounts under its new column after the optimistic cache write; focus it there.
  useEffect(() => {
    if (!pendingFocus) return;
    const button = boardRef.current?.querySelector<HTMLElement>(
      `[data-board-column="${pendingFocus.column}"] [data-move-to="${pendingFocus.id}"]`,
    );
    if (!button) return;
    button.focus();
    setPendingFocus(null);
  }, [pendingFocus, initiatives]);

  const [reschedule,setReschedule]=useState<{item:Dated;to:BoardColumn;startDate:string;endDate:string}|null>(null);
  function moveCard(i: BoardInitiative, to: BoardColumn, fromMenu: boolean, confirmed=false) {
    const from = columnOf(i);
    // The column rules would move a Next card again on Next, so a same-column drop sends nothing.
    if (!canEdit || isInitiativeSyncLocked(i) || from === to || from === "done" || to === "done") return;
    let payload: RoadmapMovePayload;
    let undo: RoadmapMovePayload;
    let message: string;
    if (kanban) {
      payload = { status: to as InitiativeStatus };
      // Progress goes back only when the server's completed rule set it (R7); a later edit survives Undo.
      undo = undoPayload(
        {
          keyResultId: i.keyResultId, teamId: i.teamId ?? "", ownerId: i.ownerId ?? "",
          status: i.status as InitiativeStatus, progressPercentage: Number(i.progressPercentage),
          startDate: i.startDate ?? "", endDate: i.endDate ?? "",
        },
        payload,
      );
      message = to === "completed" ? copy.movedCompleted : copy.movedStatus(STATUS_LABELS[to]);
    } else {
      const d = i as Dated;
      const dates = nnlDropDates(d, from as NnlColumn, to as "now" | "next" | "later", today);
      if (!fromMenu && !confirmed) {
        setReschedule({ item: d, to, ...dates });
        return;
      }
      payload = dates;
      undo = { startDate: d.startDate, endDate: d.endDate };
      message = copy.movedDates(columnName(to), ...fmtDays(dates.startDate, dates.endDate));
    }
    setMovedId(i.id);
    const token = fromMenu ? ++lastMenuMove.current : 0;
    if (fromMenu) setPendingFocus({ id: i.id, column: to });
    // mutateAsync, not per-call mutate callbacks: those fire only for the latest mutate on the hook.
    move
      .mutateAsync({ initiativeId: i.id, payload })
      .then((res: { initiative?: Initiative }) => {
        // Undo expects what the move left (E7); a board move never changes the Key Result.
        // No initiative back: no Undo, never an empty expected.
        const after = res.initiative && { ...res.initiative, keyResultId: i.keyResultId };
        toast(message, {
          duration: 8000,
          action: after && { label: copy.undo, onClick: () => void sendUndo(saveQueue, i.id, undo, after) },
        });
      })
      .catch(() => {
        failed();
        setMovedId((cur) => (cur === i.id ? null : cur));
        // The optimistic move already took focus, so the rollback remount needs it again.
        if (fromMenu && token === lastMenuMove.current) setPendingFocus({ id: i.id, column: from });
      });
  }

  function targetsFor(i: BoardInitiative, from: BoardColumn) {
    return droppable
      .filter((c) => c !== from)
      .map((c) => {
        if (kanban) return { column: c, label: columnName(c) };
        const d = nnlDropDates(i as Dated, from as NnlColumn, c as "now" | "next" | "later", today);
        return { column: c, label: copy.moveItemDates(columnName(c), ...fmtDays(d.startDate, d.endDate)) };
      });
  }

  // scroll-pt keeps a focused card clear of the sticky column headers.
  return (
    <div ref={boardRef} className="tbl max-h-[max(420px,calc(100dvh-220px))] scroll-pt-16 overflow-y-auto pb-2">
      <Dialog
        open={!!reschedule}
        onOpenChange={(open) => {
          if (!open) setReschedule(null);
        }}
      >
        {reschedule && (
          <DialogContent>
            <DialogTitle>Reschedule {reschedule.item.title}?</DialogTitle>
            <DialogDescription>
              Current dates are {reschedule.item.startDate} to {reschedule.item.endDate}. New dates are{" "}
              {reschedule.startDate} to {reschedule.endDate}. This changes delivery dates for everyone.
            </DialogDescription>
            <div className="flex justify-end gap-2">
              <button className="btn btn-line" onClick={() => setReschedule(null)}>
                Cancel
              </button>
              <button
                className="btn btn-ink"
                onClick={() => {
                  moveCard(reschedule.item, reschedule.to, false, true);
                  setReschedule(null);
                }}
              >
                Reschedule
              </button>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <div className={BOARD_GRID}>
        {columns.map((col) => {
          const inColumn = cards
            .filter((c) => columnOf(c) === col)
            .sort((a, b) => cardOrder(col)(orderable(a), orderable(b)));
          const name = columnName(col);
          const takesDrops = col !== "done";
          const accepts = Boolean(drag) && takesDrops && drag!.from !== col;
          const headId = `${uid}-${col}`;
          return (
            <section
              key={col}
              aria-labelledby={headId}
              data-testid={`board-column-${col}`}
              data-board-column={col}
              className={cn(
                "min-w-0",
                accepts && "rounded-(--r-md) bg-(--ed-accent-tint) outline-1 outline-dashed outline-(--ed-accent-rule)",
              )}
              onDragOver={(e) => {
                if (accepts) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = drag?.id ?? e.dataTransfer.getData("text/plain");
                setDrag(null);
                // Ignore anything dropped that is not a card on this board.
                const dropped = cards.find((c) => c.id === id);
                if (dropped) moveCard(dropped, col, false);
              }}
            >
              <div className="sticky top-0 z-10 bg-(--paper)">
                <h3 id={headId} className="eyebrow mb-2 flex justify-between gap-2">
                  <span>{name}</span>
                  <span>{inColumn.length}</span>
                </h3>
                {!kanban && <p className="caption mb-2">{copy.columnRule[col as keyof typeof copy.columnRule]}</p>}
              </div>
              <ul aria-label={copy.columnLabel(name, inColumn.length)} className="flex flex-col gap-2">
                {inColumn.map((i) => (
                  <li key={i.id}>
                    <RoadmapBoardCard
                      initiative={i}
                      column={col}
                      showStatus={!kanban}
                      card={card}
                      swatch={teamColor?.(i.teamId)}
                      drifted={driftIds.has(i.id)}
                      canEdit={canEdit}
                      today={today}
                      targets={targetsFor(i, col)}
                      moved={movedId === i.id}
                      dragging={drag?.id === i.id}
                      onMove={(to) => moveCard(i, to, true)}
                      onDragStart={() => setDrag({ id: i.id, from: col })}
                      onDragEnd={() => setDrag(null)}
                      onOpen={onOpenInitiative}
                      isOpen={openInitiativeId === i.id}
                    />
                  </li>
                ))}
              </ul>
              {inColumn.length === 0 && (
                <p className="caption">{canEdit && takesDrops ? copy.emptyColumn : copy.emptyColumnReadOnly}</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Design review D7: the board's columns as eyebrow bars and card blocks, no text. */
export function RoadmapBoardLoading({ viewType }: { viewType: ViewType }) {
  const n = viewType === "kanban" ? 4 : 3;
  return (
    <div data-testid="board-loading" aria-busy="true" className="tbl pb-2">
      <div className={BOARD_GRID}>
        {Array.from({ length: n }, (_, c) => (
          <div key={c} data-testid="board-loading-column" className="flex flex-col gap-2">
            <div className="skel mb-2 h-3 w-24" />
            {[0, 1, 2].map((k) => (
              <div key={k} className="skel h-24 rounded-(--r-lg) border border-(--rule)" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
