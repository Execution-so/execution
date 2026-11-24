import { Link } from "wouter";
import posthog from "posthog-js";
import type { ForYouNudgeItem } from "@/hooks/use-for-you";

const SEVERITY_COLOR: Record<ForYouNudgeItem["severity"], string> = {
  low: "bg-muted",
  medium: "bg-(--caution)",
  high: "bg-(--drift)",
};

function hrefFor(item: ForYouNudgeItem): string {
  if (item.relatedEntityType === "initiative" && item.relatedEntityId) {
    return `/initiatives/${item.relatedEntityId}`;
  }
  if (item.relatedEntityType === "key_result" && item.relatedEntityId) {
    return `/key-results/${item.relatedEntityId}`;
  }
  return "/pace";
}

interface Props {
  item: ForYouNudgeItem;
  onClick?: () => void;
}

export function NudgeRow({ item, onClick }: Props) {
  return (
    <Link
      href={hrefFor(item)}
      onClick={() => {
        posthog.capture("for_you_item_clicked", { section: "nudges", item_type: "nudge" });
        onClick?.();
      }}
      className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted transition-colors"
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${SEVERITY_COLOR[item.severity]}`} />
      <span className="text-xs text-foreground truncate flex-1">{item.title}</span>
    </Link>
  );
}
