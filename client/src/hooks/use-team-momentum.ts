import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface TeammateRow {
  id: string;
  name: string;
  role: string;
  avatar: string;
  score: number;
  delta: string;
  status: "on-track" | "at-risk";
}

export interface TeamMomentumPayload {
  mates: TeammateRow[];
  totalCount: number;
  degraded?: { sources: string[] };
}

/**
 * Fetches per-user momentum scores for a team over a rolling 7-day window.
 * Returns mates + totalCount + optional degraded envelope from the
 * `/api/workspaces/:workspaceId/teams/:teamId/momentum` endpoint.
 *
 * staleTime: 60s matches the UpcomingCard and other dashboard hooks.
 * enabled guard prevents firing before IDs are resolved after a page refresh.
 */
export function useTeamMomentum(
  workspaceId: string | null | undefined,
  teamId: string | null | undefined,
) {
  return useQuery<TeamMomentumPayload>({
    queryKey: ["team-momentum", workspaceId, teamId],
    enabled: !!workspaceId && !!teamId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/teams/${teamId}/momentum`,
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to load team momentum");
      }
      return json.data as TeamMomentumPayload;
    },
  });
}
