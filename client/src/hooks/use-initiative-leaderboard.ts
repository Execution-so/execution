import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Top initiatives ranked per mode (momentum / progress / at_risk) for the
 * `InitiativeLeaderboard` on the Momentum dashboard. The same row shape is
 * returned for every mode - only the filter + sort differs server-side.
 */

export type InitiativeLeaderboardMode = "momentum" | "progress" | "at_risk";

export interface LeaderboardRow {
  id: string;
  title: string;
  status: string;
  progressPct: number;
  /** 7-day KR-progress delta in %; can be negative. */
  momentumDelta: number;
  /** Latest drift-finding score (0 when no finding). */
  driftScore: number;
  teamLabel: string | null;
}

export function useInitiativeLeaderboard(
  workspaceId: string | null,
  mode: InitiativeLeaderboardMode
) {
  return useQuery<LeaderboardRow[]>({
    queryKey: ["initiative-leaderboard", workspaceId, mode],
    enabled: !!workspaceId,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/initiative-leaderboard?mode=${mode}`
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch initiative leaderboard");
      }
      return json.data as LeaderboardRow[];
    },
  });
}
