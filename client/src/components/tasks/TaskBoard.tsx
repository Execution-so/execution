import { useCallback, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { TaskCard } from "@/components/tasks/TaskCard";
import { useTaskCount, useTasks, useUpdateTask, type TaskFilters } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { cn } from "@/lib/utils";
import type { TaskStatus, TaskView } from "@shared/tasks";

/** Copied from RoadmapBoard (DD7, DD9): columns keep 240px and the board scrolls sideways inside .tbl. */
const BOARD_GRID = "grid grid-flow-col auto-cols-[minmax(240px,1fr)] gap-4";

type Shared = {
  filtersFor: (s: TaskStatus) => TaskFilters;
  canEdit: boolean;
  memberName: (id: string | null) => string | undefined;
};
type Pending = { id: string; status: TaskStatus };

export function TaskBoard({
  statuses,
  side,
  ...shared
}: Shared & {
  statuses: TaskStatus[];
  /** The Backlog and Cancelled counts, after the Done column. */
  side: React.ReactNode;
}) {
  const update = useUpdateTask();
  // Browsers hide getData during dragover, so the dragged card lives in state.
  const [drag, setDrag] = useState<TaskView | null>(null);
  const [movedId, setMovedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  // The latest menu move; a failed older move must not pull focus away from a newer one.
  const lastMenuMove = useRef(0);
  const focused = useCallback(() => setPending(null), []);

  function move(t: TaskView, to: TaskStatus, fromMenu: boolean) {
    const from = t.status;
    if (!shared.canEdit || from === to) return;
    setMovedId(t.id);
    const token = fromMenu ? ++lastMenuMove.current : 0;
    // The card remounts under its new column after the optimistic write; it takes focus there.
    if (fromMenu) setPending({ id: t.id, status: to });
    // mutateAsync, not per-call mutate callbacks: those fire only for the latest mutate on the hook.
    update
      .mutateAsync({ key: t.key, patch: { status: to } })
      .then(() =>
        toast(copy.board.moved(t.key, copy.status[to]), {
          duration: 8000,
          action: { label: copy.board.undo, onClick: () => update.mutate({ key: t.key, patch: { status: from } }) },
        }),
      )
      .catch(() => {
        // The hook put the caches back and said so.
        setMovedId((cur) => (cur === t.id ? null : cur));
        if (fromMenu && token === lastMenuMove.current) setPending({ id: t.id, status: from });
      });
  }

  // scroll-pt keeps a focused card clear of the sticky column headers.
  return (
    <div className="tbl max-h-[max(420px,calc(100dvh-220px))] scroll-pt-16 overflow-y-auto pb-2">
      <div className={BOARD_GRID}>
        {statuses.map((s) => (
          <TaskColumn
            key={s}
            status={s}
            {...shared}
            drag={drag}
            movedId={movedId}
            pending={pending}
            onFocused={focused}
            onMove={move}
            onDrag={setDrag}
          />
        ))}
        {side}
      </div>
    </div>
  );
}

function TaskColumn({
  status,
  filtersFor,
  canEdit,
  memberName,
  drag,
  movedId,
  pending,
  onFocused,
  onMove,
  onDrag,
}: Shared & {
  status: TaskStatus;
  drag: TaskView | null;
  movedId: string | null;
  pending: Pending | null;
  onFocused: () => void;
  onMove: (t: TaskView, to: TaskStatus, fromMenu: boolean) => void;
  onDrag: (t: TaskView | null) => void;
}) {
  const q = useTasks(filtersFor(status));
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;
  const label = copy.status[status];
  const accepts = canEdit && !!drag && drag.status !== status;
  const headId = useId();

  return (
    <section
      aria-labelledby={headId}
      data-testid={`board-column-${status}`}
      data-board-column={status}
      className={cn("min-w-0", accepts && "rounded-(--r-md) bg-(--ed-accent-tint) outline-1 outline-dashed outline-(--ed-accent-rule)")}
      onDragOver={(e) => {
        if (accepts) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrag(null);
        // Ignore anything dropped that is not a card on this board.
        if (drag) onMove(drag, status, false);
      }}
    >
      <div className="sticky top-0 z-10 bg-(--paper)">
        <h3 id={headId} className="eyebrow mb-2 flex justify-between gap-2">
          <span>{label}</span>
          {q.data && <span>{total}</span>}
        </h3>
      </div>
      {q.isPending ? (
        <ul aria-busy="true" aria-label={label} className="flex flex-col gap-2">
          {[0, 1, 2].map((k) => (
            <li key={k} className="skel h-24 rounded-(--r-lg) border border-(--rule)" />
          ))}
        </ul>
      ) : !q.data ? (
        <div className="alert-drift flex items-center justify-between gap-2">
          <span>{copy.board.loadFailed}</span>
          <button type="button" className="btn btn-line btn-sm" onClick={() => void q.refetch()}>
            {copy.board.retry}
          </button>
        </div>
      ) : (
        <>
          <ul aria-label={copy.board.columnLabel(label, total)} className="flex flex-col gap-2">
            {items.map((t) => (
              <li key={t.id}>
                <TaskCard
                  task={t}
                  assigneeName={memberName(t.assigneeId)}
                  canEdit={canEdit}
                  moved={movedId === t.id}
                  dragging={drag?.id === t.id}
                  focusNow={pending?.id === t.id && pending.status === status}
                  onFocused={onFocused}
                  onMove={(to) => onMove(t, to, true)}
                  onDragStart={() => onDrag(t)}
                  onDragEnd={() => onDrag(null)}
                />
              </li>
            ))}
          </ul>
          {items.length === 0 && canEdit && <p className="caption">{copy.board.emptyColumn}</p>}
          {q.hasNextPage && (
            <button
              type="button"
              className="btn btn-line btn-sm mt-2 w-full"
              aria-busy={q.isFetchingNextPage}
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchNextPageError ? copy.board.retry : copy.board.showMore}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** Backlog and Cancelled as counts (R-B: no cycle on these). One with tasks opens as a column. */
export function SideCounts({
  filtersFor,
  open,
  onToggle,
}: {
  filtersFor: (s: TaskStatus) => TaskFilters;
  open: TaskStatus[];
  onToggle: (s: TaskStatus) => void;
}) {
  return (
    <aside data-testid="board-side" className="flex flex-col items-start gap-2">
      {(["backlog", "cancelled"] as const).map((s) => (
        <SideCount key={s} status={s} filters={filtersFor(s)} open={open.includes(s)} onToggle={() => onToggle(s)} />
      ))}
    </aside>
  );
}

function SideCount({ status, filters, open, onToggle }: { status: TaskStatus; filters: TaskFilters; open: boolean; onToggle: () => void }) {
  const q = useTaskCount(filters);
  if (q.data === undefined) return null;
  const text = copy.board.count(copy.status[status], q.data);
  if (q.data === 0) return <span className="eyebrow">{text}</span>;
  return (
    <button type="button" className="btn btn-line btn-sm" aria-pressed={open} onClick={onToggle}>
      {text}
    </button>
  );
}
