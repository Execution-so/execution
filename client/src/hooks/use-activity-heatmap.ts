/**
 * useActivityHeatmap - workspace activity heatmap data (Strategy / OKR check-ins
 * / PR merges / Decisions) over a rolling N-day window.
 *
 * Backed by GET /api/workspaces/:workspaceId/dashboard/activity-heatmap?days=N.
 * staleTime 5min - the underlying audit log doesn't churn fast enough to
 * justify shorter than that for a dashboard tile.
 *
 * `days` is clamped server-side to [1, 60]; default 14.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export type HeatmapRowName =
  | "Strategy"
  | "OKR check-ins"
  | "PR merges"
  | "Decisions";

export interface HeatmapRow {
  name: HeatmapRowName;
  /** Per-day intensity bucket, length = days. Values are 0..4. */
  cells: number[];
  /** Events in the window (the cells are buckets, not counts). */
  total: number;
}

export interface ActivityHeatmapData {
  rows: HeatmapRow[];
  /** Window edges as ISO strings (server returns Date; JSON-serialised). */
  windowStart: string;
  windowEnd: string;
}

export const ACTIVITY_HEATMAP_QUERY_KEY = "dashboard-activity-heatmap" as const;

export interface UseActivityHeatmapArgs {
  workspaceId: string | null | undefined;
  days?: number;
}

export function useActivityHeatmap(args: UseActivityHeatmapArgs) {
  const { workspaceId, days } = args;
  return useQuery<ActivityHeatmapData>({
    queryKey: [ACTIVITY_HEATMAP_QUERY_KEY, workspaceId, days ?? null],
    enabled: !!workspaceId,
    staleTime: 300_000,
    queryFn: async () => {
      const qs = days ? `?days=${days}` : "";
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/activity-heatmap${qs}`,
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch activity heatmap");
      }
      return json.data as ActivityHeatmapData;
    },
  });
}
