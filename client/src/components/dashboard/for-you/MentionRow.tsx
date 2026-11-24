import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import posthog from "posthog-js";
import { apiRequest } from "@/lib/queryClient";
import type { ForYouMentionItem } from "@/hooks/use-for-you";
import { FOR_YOU_QUERY_KEY } from "@/hooks/use-for-you";

interface Props {
  item: ForYouMentionItem;
}

function hrefFor(item: ForYouMentionItem): string {
  if (item.relatedEntityType === "initiative" && item.relatedEntityId) {
    return `/initiatives/${item.relatedEntityId}`;
  }
  return "/";
}

export function MentionRow({ item }: Props) {
  const qc = useQueryClient();
  const markRead = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(
        "PATCH",
        `/api/notifications/${item.id}/read`,
      );
      return res.ok
        ? res.json()
        : Promise.reject(new Error(`HTTP ${res.status}`));
    },
    onMutate: () => {
      qc.setQueriesData({ queryKey: [FOR_YOU_QUERY_KEY] }, (old: unknown) => {
        if (!old || typeof old !== "object") return old;
        const payload = old as {
          mentions: { items: ForYouMentionItem[]; count: number };
          totalUnread: number;
        };
        return {
          ...payload,
          mentions: {
            items: payload.mentions.items.filter(
              (i: ForYouMentionItem) => i.id !== item.id,
            ),
            count: Math.max(0, payload.mentions.count - 1),
          },
          totalUnread: Math.max(0, payload.totalUnread - 1),
        };
      });
    },
    onSuccess: () => {
      posthog.capture("for_you_action_taken", { section: "mentions", action: "mark_read", success: true });
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
    onError: () => {
      posthog.capture("for_you_action_taken", { section: "mentions", action: "mark_read", success: false });
      toast.error("Failed to mark as read");
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
  });

  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted transition-colors group">
      <Link
        href={hrefFor(item)}
        onClick={() => posthog.capture("for_you_item_clicked", { section: "mentions", item_type: "mention" })}
        className="flex-1 min-w-0"
      >
        <p className="text-xs text-foreground truncate">{item.title}</p>
        {item.snippet && (
          <p className="text-[10px] text-muted-foreground truncate">
            {item.snippet}
          </p>
        )}
      </Link>
      <button
        onClick={(e) => {
          e.preventDefault();
          markRead.mutate();
        }}
        disabled={markRead.isPending}
        aria-label="Mark as read"
        title="Mark as read"
        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        {markRead.isPending ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
}
