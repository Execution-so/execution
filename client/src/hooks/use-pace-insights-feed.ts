import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export type InsightSeverity = "low" | "medium" | "high";

export interface PaceInsightFeedItem {
  id: string;
  insightType: string;
  title: string;
  description: string | null;
  severity: InsightSeverity;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: string;
}

export interface PaceInsightsFeedPayload {
  items: PaceInsightFeedItem[];
  count: number;
}

export const PACE_INSIGHTS_FEED_KEY = "pace-insights-feed" as const;

export function usePaceInsightsFeed(limit = 5) {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  return useQuery<PaceInsightsFeedPayload>({
    queryKey: [PACE_INSIGHTS_FEED_KEY, wsId, limit],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${wsId}/dashboard/pace-insights?limit=${limit}`,
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "Failed to fetch pace insights");
      return json.data as PaceInsightsFeedPayload;
    },
    enabled: !!wsId,
    staleTime: 30_000,
  });
}

export function useDismissPaceInsight() {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (insightId: string) => {
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${wsId}/pulse-insights/${insightId}/dismiss`,
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "Dismiss failed");
    },
    onMutate: async (insightId) => {
      await qc.cancelQueries({ queryKey: [PACE_INSIGHTS_FEED_KEY, wsId] });
      const previous = qc.getQueriesData<PaceInsightsFeedPayload>({
        queryKey: [PACE_INSIGHTS_FEED_KEY, wsId],
      });
      previous.forEach(([key, data]) => {
        if (!data) return;
        qc.setQueryData<PaceInsightsFeedPayload>(key, {
          items: data.items.filter((i) => i.id !== insightId),
          count: Math.max(0, data.count - 1),
        });
      });
      return { previous };
    },
    onError: (_e, _id, ctx) => {
      ctx?.previous.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: [PACE_INSIGHTS_FEED_KEY, wsId] });
    },
  });
}
