import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { useAuth } from "@/context/AuthContext";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { shellCopy } from "@/lib/copy/shell";
import { apiRequest } from "@/lib/queryClient";
import { SkeletonCard } from "@/components/ui/skeleton-screens";
import { EmptyState } from "@/components/ui/empty-state";
import type {
  PaceInsightFeedItem,
  InsightSeverity,
} from "@/hooks/use-pace-insights-feed";

const PAGE_SIZE = 20;

interface PageResponse {
  items: PaceInsightFeedItem[];
  count: number;
  hasMore: boolean;
}

/**
 * Full-page Pace insights deep-link. Branched-to from PaceFAB when
 * `usePaceInsightsFeed` reports `count > 0` - clicking the dot used to
 * `openChat()` which didn't actually surface the insights themselves.
 *
 * Uses local pagination state (not React Query) so Load More can append
 * pages without colliding with the dashboard card's cache key - the
 * shared `usePaceInsightsFeed` hook stays untouched and continues to
 * power the FAB dot count + dashboard card.
 */
export function PaceInsightsPage() {
  const density = useDensity();
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;

  const [pages, setPages] = useState<PaceInsightFeedItem[][]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const insights = pages.flat();
  const offset = insights.length;

  // Synchronous in-flight guard so two rapid clicks (or programmatic calls)
  // can't bypass the React-state-based isLoadingMore guard during the gap
  // between handleLoadMore firing and fetchPage scheduling its setState.
  const isLoadingMoreRef = useRef(false);

  const fetchPage = useCallback(
    async (offsetParam: number, isInitial: boolean) => {
      if (!wsId) return;
      if (isInitial) {
        setIsLoading(true);
        setError(null);
      } else {
        setIsLoadingMore(true);
      }
      try {
        const res = await apiRequest(
          "GET",
          `/api/workspaces/${wsId}/dashboard/pace-insights?limit=${PAGE_SIZE}&offset=${offsetParam}`,
        );
        const json = (await res.json()) as { success: boolean; data?: PageResponse; error?: string };
        if (!json.success || !json.data) {
          throw new Error(json.error ?? "Failed to load insights");
        }
        if (isInitial) {
          setPages([json.data.items]);
        } else {
          setPages((prev) => [...prev, json.data!.items]);
        }
        setHasMore(json.data.hasMore);
      } catch (err) {
        if (isInitial) {
          setError(err instanceof Error ? err.message : "Failed to load insights");
        } else {
          toast.error("Couldn't load more insights. Try again.");
        }
      } finally {
        if (isInitial) {
          setIsLoading(false);
        } else {
          setIsLoadingMore(false);
          isLoadingMoreRef.current = false;
        }
      }
    },
    [wsId],
  );

  useEffect(() => {
    if (!wsId) return;
    void fetchPage(0, true);
  }, [wsId, fetchPage]);

  const handleRetry = () => {
    setPages([]);
    setHasMore(false);
    void fetchPage(0, true);
  };

  const handleLoadMore = () => {
    if (isLoadingMoreRef.current || !hasMore) return;
    isLoadingMoreRef.current = true;
    void fetchPage(offset, false);
  };

  return (
    <>
      {/* Breadcrumb */}
      <nav
        className="flex items-center gap-2 text-xs mb-3"
        aria-label="Breadcrumb"
        style={{ color: tokens.fg[4] }}
      >
        <Link href="/dashboard" style={{ color: tokens.fg[4] }}>
          Home
        </Link>
        <span aria-hidden>›</span>
        <Link href="/pace" style={{ color: tokens.fg[4] }}>
          Pace
        </Link>
        <span aria-hidden>›</span>
        <span style={{ color: tokens.fg[2] }}>Insights</span>
      </nav>

      {/* Header */}
      <header className="mb-6">
        <h1
          className="flex items-center gap-2"
          style={{ font: '500 28px/1.2 Inter, system-ui, sans-serif', color: tokens.fg[1] }}
        >
          <Bell size={22} aria-hidden />
          {shellCopy.paceInsights.title}
        </h1>
        <p className="text-sm mt-1" style={{ color: tokens.fg[4] }}>
          {shellCopy.paceInsights.subtitle}
        </p>
      </header>

      {/* Body */}
      {isLoading ? (
        <div className="space-y-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-xl"
          style={{
            background: tokens.bg.surface,
            border: `1px solid ${tokens.border.default}`,
            padding: density.cardPad,
          }}
        >
          <p className="text-sm" style={{ color: tokens.fg[2] }}>
            I couldn't load your insights right now. Try refreshing the page.
          </p>
          <button
            type="button"
            onClick={handleRetry}
            className="mt-3 text-sm rounded-md"
            style={{
              background: tokens.bg.elevated,
              color: tokens.fg[1],
              border: `1px solid ${tokens.border.default}`,
              padding: "6px 12px",
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      ) : insights.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={shellCopy.paceInsights.emptyTitle}
          description={shellCopy.paceInsights.emptyDescription}
        />
      ) : (
        <>
          <div className="space-y-3">
            {insights.map((insight) => (
              <article
                key={insight.id}
                data-testid={`pace-insight-row-${insight.id}`}
                className="rounded-xl"
                style={{
                  background: tokens.bg.surface,
                  border: `1px solid ${tokens.border.default}`,
                  padding: density.cardPad,
                }}
              >
                <h3 className="text-sm font-medium" style={{ color: tokens.fg[1] }}>
                  {insight.title}
                </h3>
                {insight.description && (
                  <p className="text-xs mt-1" style={{ color: tokens.fg[3] }}>
                    {insight.description}
                  </p>
                )}
                <div className="flex items-center gap-2 mt-3 text-[11px]">
                  <span
                    className="px-2 py-0.5 rounded-full font-mono uppercase tracking-wide"
                    style={severityPillStyle(insight.severity)}
                  >
                    {insight.severity}
                  </span>
                  <span style={{ color: tokens.fg[4] }}>{insight.insightType}</span>
                  <span style={{ color: tokens.fg[4] }}>·</span>
                  <span style={{ color: tokens.fg[4] }}>
                    {formatDistanceToNow(new Date(insight.createdAt), { addSuffix: true })}
                  </span>
                </div>
              </article>
            ))}
          </div>

          {/* Pagination footer */}
          <div className="mt-6 flex items-center justify-center">
            {hasMore ? (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="text-sm rounded-md inline-flex items-center gap-2"
                style={{
                  background: tokens.bg.elevated,
                  color: tokens.fg[1],
                  border: `1px solid ${tokens.border.default}`,
                  padding: "8px 16px",
                  cursor: isLoadingMore ? "not-allowed" : "pointer",
                  opacity: isLoadingMore ? 0.6 : 1,
                }}
              >
                {isLoadingMore && <Loader2 size={14} className="animate-spin" aria-hidden />}
                Load more
              </button>
            ) : (
              <span className="text-xs" style={{ color: tokens.fg[4] }}>
                All caught up
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}

function severityPillStyle(severity: InsightSeverity): React.CSSProperties {
  if (severity === "high") {
    return {
      background: `${tokens.status.errorLight}20`,
      color: tokens.status.errorLight,
    };
  }
  if (severity === "medium") {
    return {
      background: `${tokens.status.warningLight}20`,
      color: tokens.status.warningLight,
    };
  }
  return {
    background: `${tokens.fg[1]}10`,
    color: tokens.fg[3],
  };
}

export default PaceInsightsPage;
