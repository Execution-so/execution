import { Link } from "wouter";
import { TaskStatusMenu } from "@/components/tasks/TaskStatusMenu";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { cn } from "@/lib/utils";
import type { TaskPriority, TaskStatus, TaskView } from "@shared/tasks";

/** DD8: priority is always a word; none renders nothing. */
export function Priority({ priority }: { priority: TaskPriority }) {
  if (priority === "none") return null;
  const cls = priority === "urgent" ? "stamp stamp-drift" : priority === "high" ? "stamp stamp-caution" : "caption";
  return (
    <span data-priority={priority} className={cls}>
      {copy.priority[priority]}
    </span>
  );
}

export const STATUS_STAMP: Record<TaskStatus, string> = {
  backlog: "stamp-quiet",
  todo: "stamp-quiet",
  cancelled: "stamp-quiet",
  in_progress: "stamp-accent",
  done: "stamp-steady",
};

export const initials = (name: string | undefined) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function TaskCard({
  task: t,
  assigneeName,
  canEdit,
  moved,
  dragging,
  focusNow,
  onFocused,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  task: TaskView;
  assigneeName: string | undefined;
  canEdit: boolean;
  moved: boolean;
  dragging: boolean;
  focusNow: boolean;
  onFocused: () => void;
  onMove: (to: TaskStatus) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const href = `/tasks/${t.key}`;
  return (
    <article
      className={cn("card relative isolate flex flex-col gap-1.5 p-3", dragging && "opacity-50", moved && "board-moved")}
      draggable={canEdit}
      onDragStart={
        canEdit
          ? (e) => {
              // Firefox starts a drag only once data is set.
              e.dataTransfer.setData("text/plain", t.id);
              e.dataTransfer.effectAllowed = "move";
              onDragStart();
            }
          : undefined
      }
      onDragEnd={onDragEnd}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <span className="mono caption block">{t.key}</span>
          <Link href={href} draggable={false} className="font-medium text-(--ink-1) line-clamp-2 after:absolute after:inset-0">
            {t.title}
          </Link>
        </div>
        {canEdit && (
          <TaskStatusMenu taskId={t.id} taskKey={t.key} status={t.status} focusNow={focusNow} onFocused={onFocused} onMove={onMove} />
        )}
      </div>
      {t.initiativeTitle && (
        <span className="caption truncate" title={t.initiativeTitle}>
          {t.initiativeTitle}
        </span>
      )}
      {(t.priority !== "none" || assigneeName) && (
        <div className="flex items-center justify-between gap-2">
          <Priority priority={t.priority} />
          {assigneeName && (
            <span className="mono caption ml-auto" title={assigneeName}>
              {initials(assigneeName)}
            </span>
          )}
        </div>
      )}
    </article>
  );
}
