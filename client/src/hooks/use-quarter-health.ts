import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface QuarterHealthRow {
  planId: string;
  planName: string;
  daysRemaining: number;
  currentProgressPct: number;
  forecastGainPct: number;
  forecastFinalPct: number;
  band: "green" | "amber" | "red";
}

interface EnvelopeResponse {
  success: boolean;
  data?: { items?: QuarterHealthRow[] };
}

export function useQuarterHealth(workspaceId: string | null) {
  return useQuery({
    queryKey: ["quarter-health", workspaceId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${workspaceId}/dashboard/quarter-health`);
      if (!res.ok) throw new Error("Failed to load quarter health");
      const body = (await res.json()) as EnvelopeResponse;
      return body.data?.items ?? [];
    },
    enabled: !!workspaceId,
    staleTime: 60_000,
  });
}
