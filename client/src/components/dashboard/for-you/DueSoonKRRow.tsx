import { Link } from "wouter";
import posthog from "posthog-js";
import type { ForYouDueSoonItem } from "@/hooks/use-for-you";

interface Props {
  item: ForYouDueSoonItem;
  onClick?: () => void;
}

export function DueSoonKRRow({ item, onClick }: Props) {
  const label =
    item.dueInDays === 0
      ? "due today"
      : item.dueInDays === 1
      ? "due tomorrow"
      : `due in ${item.dueInDays}d`;
  return (
    <Link
      href={`/plans/${item.planId}?kr=${item.krId}`}
      onClick={() => {
        posthog.capture("for_you_item_clicked", { section: "due_soon", item_type: "kr" });
        onClick?.();
      }}
      className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
    >
      <span className="text-xs text-foreground truncate">{item.krTitle}</span>
      <span className="text-[10px] text-muted-foreground whitespace-nowrap">
        {label}
      </span>
    </Link>
  );
}
