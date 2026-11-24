import { Link } from "wouter";
import posthog from "posthog-js";
import type { ForYouOverdueItem } from "@/hooks/use-for-you";

interface Props {
  item: ForYouOverdueItem;
  onClick?: () => void;
}

export function OverdueKRRow({ item, onClick }: Props) {
  return (
    <Link
      href={`/plans/${item.planId}?kr=${item.krId}`}
      onClick={() => {
        posthog.capture("for_you_item_clicked", { section: "overdue", item_type: "kr" });
        onClick?.();
      }}
      className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
    >
      <span className="text-xs text-foreground truncate">{item.krTitle}</span>
      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-(--drift-tint) text-(--drift) whitespace-nowrap">
        {item.overdueByDays}d overdue
      </span>
    </Link>
  );
}
