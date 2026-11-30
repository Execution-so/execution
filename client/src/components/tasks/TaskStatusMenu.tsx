import { useEffect, useRef } from "react";
import { MoveRight } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { TASK_STATUSES, type TaskStatus } from "@shared/tasks";

/** The Move to menu on every card: the keyboard and screen reader path for a status change. */
export function TaskStatusMenu({
  taskId,
  taskKey,
  status,
  focusNow,
  onFocused,
  onMove,
}: {
  taskId: string;
  taskKey: string;
  status: TaskStatus;
  /** The card just moved here from this menu: take focus once mounted. */
  focusNow: boolean;
  onFocused: () => void;
  onMove: (to: TaskStatus) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // Set only when a move is chosen, so Escape and outside clicks keep Radix's focus return.
  const moved = useRef(false);

  useEffect(() => {
    if (!focusNow) return;
    button.current?.focus();
    onFocused();
  }, [focusNow, onFocused]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={button}
          type="button"
          data-move-to={taskId}
          aria-label={copy.board.moveTo(taskKey)}
          className="btn btn-line btn-sm relative z-10 shrink-0 pointer-coarse:min-w-11"
        >
          <MoveRight className="h-4 w-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (moved.current) e.preventDefault();
          moved.current = false;
        }}
      >
        {TASK_STATUSES.filter((s) => s !== status).map((s) => (
          <DropdownMenuItem
            key={s}
            onSelect={() => {
              moved.current = true;
              onMove(s);
            }}
          >
            {copy.status[s]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
