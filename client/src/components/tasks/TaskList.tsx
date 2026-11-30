import { Link } from "wouter";
import { Priority, STATUS_STAMP } from "@/components/tasks/TaskCard";
import { useTasks, type TaskFilters } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { cn } from "@/lib/utils";
import type { TaskStatus } from "@shared/tasks";

const h = copy.list;
const COLS = 6;

/** List view: rows grouped by status, one query per group (the board's cache keys). The title column stays sticky. */
export function TaskList({
  statuses,
  filtersFor,
  memberName,
}: {
  statuses: TaskStatus[];
  filtersFor: (s: TaskStatus) => TaskFilters;
  memberName: (id: string | null) => string | undefined;
}) {
  return (
    <div className="card tbl tbl-sticky overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr>
            {[h.task, h.priority, h.status, h.initiative, h.assignee, h.due].map((t) => (
              <th key={t} className="th text-left">
                {t}
              </th>
            ))}
          </tr>
        </thead>
        {statuses.map((s) => (
          <Group key={s} status={s} filters={filtersFor(s)} memberName={memberName} />
        ))}
      </table>
    </div>
  );
}

function Group({ status, filters, memberName }: { status: TaskStatus; filters: TaskFilters; memberName: (id: string | null) => string | undefined }) {
  const q = useTasks(filters);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const label = copy.status[status];
  return (
    <tbody data-testid={`list-group-${status}`}>
      <tr>
        <th colSpan={COLS} scope="colgroup" className="eyebrow px-4 pb-2 pt-4 text-left">
          {q.data ? copy.board.count(label, q.data.pages[0].total) : label}
        </th>
      </tr>
      {q.isPending && (
        <tr>
          <td colSpan={COLS} className="px-4 py-2">
            <div aria-busy="true" className="skel h-6" />
          </td>
        </tr>
      )}
      {q.isError && !q.data && (
        <tr>
          <td colSpan={COLS} className="px-4 py-2">
            <div className="alert-drift flex items-center justify-between gap-2">
              <span>{copy.board.loadFailed}</span>
              <button type="button" className="btn btn-line btn-sm" onClick={() => void q.refetch()}>
                {copy.board.retry}
              </button>
            </div>
          </td>
        </tr>
      )}
      {items.map((t) => (
        <tr key={t.id}>
          <td className="px-4 py-3">
            <span className="mono caption block">{t.key}</span>
            <Link href={`/tasks/${t.key}`} className="font-medium text-(--ink-1)">
              {t.title}
            </Link>
          </td>
          <td className="px-4 py-3">
            <Priority priority={t.priority} />
          </td>
          <td className="px-4 py-3">
            <span className={cn("stamp", STATUS_STAMP[t.status])}>{copy.status[t.status]}</span>
          </td>
          <td className="caption px-4 py-3">{t.initiativeTitle}</td>
          <td className="px-4 py-3 text-(--ink-2)">{memberName(t.assigneeId)}</td>
          <td className="mono caption px-4 py-3">{t.dueDate}</td>
        </tr>
      ))}
      {q.hasNextPage && (
        <tr>
          <td colSpan={COLS} className="px-4 py-2">
            <button type="button" className="btn btn-line btn-sm" aria-busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchNextPageError ? copy.board.retry : copy.board.showMore}
            </button>
          </td>
        </tr>
      )}
    </tbody>
  );
}
