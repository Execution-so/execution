import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ATTENTION_SLOT_REGISTRY } from "@/components/dashboard/attention-slot-registry";

export type DriftTrendPeriod = "7d" | "30d" | "90d";
export type DriftSeverity = "LOW" | "MEDIUM" | "HIGH";

export interface DriftTrendPayload {
  series: number[];
  score: number | null;
  severity: DriftSeverity | null;
  delta: number;
  sampleCount: number;
}

export interface MetricSparklinePayload {
  series: number[];
}

interface Envelope<T> {
  success: boolean;
  data: T;
}

/**
 * Fetches the workspace drift-score time series for the requested rolling
 * period. The payload models nullable `score` + `severity` so the dashboard
 * can render the inactive-workspace state without inventing a placeholder
 * score (D1).
 */
export function useDriftTrend(workspaceId: string | null, period: DriftTrendPeriod) {
  return useQuery({
    queryKey: ["dashboard", "drift-trend", workspaceId, period],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/drift-trend?period=${period}`,
      );
      if (!res.ok) throw new Error("Failed to load drift trend");
      const env = (await res.json()) as Envelope<DriftTrendPayload>;
      return env.data;
    },
    enabled: Boolean(workspaceId),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Fetches a sparkline series for an Attention Strip slot, if and only if
 * the slot's registry entry defines a `sparkPath`. Slots without a
 * `sparkPath` (the original six) short-circuit to `undefined`, so the
 * Attention tile can render its single-value pill unchanged.
 *
 * NOTE: `sparkPath` is added to the registry in Task 9 of the dashboard
 * time-series plan. Until that lands, this hook is safe to call for any
 * slotKey - the optional chain on the registry definition returns
 * `undefined`, the query is disabled, and the consumer sees `data ===
 * undefined`.
 */
export function useAttentionSlotSeries(workspaceId: string | null, slotKey: string) {
  const def = ATTENTION_SLOT_REGISTRY[slotKey] as
    | { sparkPath?: (wsId: string) => string }
    | undefined;
  const sparkPath = workspaceId ? def?.sparkPath?.(workspaceId) : undefined;
  return useQuery({
    queryKey: ["dashboard", "metric-sparkline", workspaceId, slotKey],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api${sparkPath!}`);
      if (!res.ok) throw new Error("Failed to load sparkline");
      const env = (await res.json()) as Envelope<MetricSparklinePayload>;
      return env.data;
    },
    enabled: Boolean(workspaceId) && Boolean(sparkPath),
    staleTime: 5 * 60_000,
  });
}
