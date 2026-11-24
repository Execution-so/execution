import { Link } from "wouter";
import posthog from "posthog-js";
import type { ForYouInitiativeItem } from "@/hooks/use-for-you";

const STATUS_LABEL: Record<ForYouInitiativeItem["status"], string> = {
  blocked: "Blocked",
  in_progress: "Active",
  not_started: "Planned",
};

const STATUS_CLASS: Record<ForYouInitiativeItem["status"], string> = {
  blocked: "bg-(--drift-tint) text-(--drift)",
  in_progress: "bg-accent text-primary",
  not_started: "bg-muted text-muted-foreground",
};

interface Props {
  item: ForYouInitiativeItem;
  onClick?: () => void;
}

export function YourInitiativeRow({ item, onClick }: Props) {
  return (
    <Link
      href={`/initiatives/${item.id}`}
      onClick={() => {
        posthog.capture("for_you_item_clicked", { section: "your_initiatives", item_type: "initiative" });
        onClick?.();
      }}
      className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
    >
      {item.teamColor && (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: item.teamColor }}
        />
      )}
      <span className="text-xs text-foreground truncate flex-1">{item.title}</span>
      <span
        className={`text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap ${STATUS_CLASS[item.status]}`}
      >
        {STATUS_LABEL[item.status]}
      </span>
    </Link>
  );
}
