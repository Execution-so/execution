/**
 * usePaceNudges - list of open drift findings for the dashboard nudge rail.
 *
 * Backed by GET /api/workspaces/:workspaceId/dashboard/pace-nudges.
 * staleTime 30s - short because the rail can shift quickly when findings
 * resolve, snooze, or appear. The endpoint is paginated server-side
 * (default limit 5).
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface PaceNudge {
  id: string;
  text: string;
  severity: "red" | "amber" | "violet";
  entityType: "driftFinding" | "initiative" | "kr";
  entityId: string;
  teamId: string | null;
  when: string;
  createdAt: string;
}

export interface PaceNudgesData {
  nudges: PaceNudge[];
}

export const PACE_NUDGES_QUERY_KEY = "dashboard-pace-nudges" as const;

export interface UsePaceNudgesArgs {
  workspaceId: string | null | undefined;
  teamId?: string;
  userId?: string;
  staleTime?: number;
}

export function usePaceNudges(args: UsePaceNudgesArgs) {
  const { workspaceId, teamId, userId, staleTime } = args;
  return useQuery<PaceNudgesData>({
    queryKey: [PACE_NUDGES_QUERY_KEY, workspaceId, teamId ?? null, userId ?? null],
    enabled: !!workspaceId,
    staleTime: staleTime ?? 30_000,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (teamId) params.set("teamId", teamId);
      if (userId) params.set("userId", userId);
      const qs = params.toString();
      const url = `/api/workspaces/${workspaceId}/dashboard/pace-nudges${qs ? `?${qs}` : ""}`;
      const res = await apiRequest("GET", url);
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch pace nudges");
      }
      return json.data as PaceNudgesData;
    },
  });
}
