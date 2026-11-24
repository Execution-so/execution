import { useState } from "react";
import { useLocation } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Sparkles, X } from "lucide-react";
import posthog from "posthog-js";
import {
  usePaceInsightsFeed,
  useDismissPaceInsight,
  type PaceInsightFeedItem,
  type InsightSeverity,
} from "@/hooks/use-pace-insights-feed";

const SEVERITY_CLASS: Record<InsightSeverity, string> = {
  low: "bg-muted text-muted-foreground border-border",
  medium: "bg-(--caution-tint) text-(--caution) border-(--caution-rule)",
  high: "bg-(--drift-tint) text-(--drift) border-(--drift-rule)",
};

function hrefFor(item: PaceInsightFeedItem): string | null {
  if (!item.relatedEntityId) return null;
  switch (item.relatedEntityType) {
    case "initiative": return `/initiatives/${item.relatedEntityId}`;
    case "key_result": return `/key-results/${item.relatedEntityId}`;
    case "plan":       return `/plans/${item.relatedEntityId}`;
    default:           return null;
  }
}

export function PaceInsightsFeedCard() {
  const [, navigate] = useLocation();
  const { data, isLoading } = usePaceInsightsFeed(5);
  const dismiss = useDismissPaceInsight();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const items = data?.items ?? [];

  const handleRowClick = (item: PaceInsightFeedItem) => {
    const href = hrefFor(item);
    posthog.capture("pace_insight_clicked", { hasEntity: !!href, severity: item.severity });
    if (href) {
      navigate(href);
    } else {
      setExpandedId((prev) => (prev === item.id ? null : item.id));
    }
  };

  const handleDismiss = (e: React.MouseEvent, item: PaceInsightFeedItem) => {
    e.stopPropagation();
    posthog.capture("pace_insight_dismissed", { severity: item.severity });
    dismiss.mutate(item.id);
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center text-primary">
          <Sparkles size={16} />
        </div>
        <div className="flex-1">
          <h3 className="font-medium text-foreground leading-tight">Pace insights</h3>
          <p className="text-xs text-muted-foreground">Proactive nudges from your AI co-pilot</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 size={20} className="animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="text-sm text-muted-foreground py-6 text-center">
          Pace is listening. First insights appear within a week.
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const expanded = expandedId === item.id;
            return (
              <li
                key={item.id}
                onClick={() => handleRowClick(item)}
                className="group flex items-start gap-3 p-3 rounded-lg bg-muted border border-border hover:border-border transition-colors cursor-pointer"
                data-testid={`pace-insight-row-${item.id}`}
              >
                <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap mt-0.5 ${SEVERITY_CLASS[item.severity]}`}>
                  {item.severity}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-foreground line-clamp-2">{item.title}</div>
                  {expanded && item.description && (
                    <div className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">{item.description}</div>
                  )}
                  <div className="text-xs text-muted-foreground mt-1">
                    {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                  </div>
                </div>
                <button
                  aria-label="Dismiss insight"
                  onClick={(e) => handleDismiss(e, item)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-muted-foreground p-1"
                >
                  <X size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
