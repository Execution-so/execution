/**
 * useSetupState - workspace setup checklist state for the dashboard activation
 * hero.
 *
 * Backed by GET /api/workspaces/:workspaceId/dashboard/setup-state.
 * staleTime 120s - these flags change slowly (you don't suddenly invite
 * a teammate every few seconds) so a fairly long stale window is fine.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface WorkspaceSetupState {
  reviewedDrafts: boolean;
  createdTeam: boolean;
  invitedTeammates: boolean;
  connectedTools: boolean;
  /** False where the tier allows one team (Cloud Free, self-host): no team step, and isComplete leaves it out. */
  teamStep: boolean;
  isComplete: boolean;
}

export const SETUP_STATE_QUERY_KEY = "dashboard-setup-state" as const;

export function useSetupState(workspaceId: string | null | undefined) {
  return useQuery<WorkspaceSetupState>({
    queryKey: [SETUP_STATE_QUERY_KEY, workspaceId],
    enabled: !!workspaceId,
    staleTime: 120_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/setup-state`,
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch setup state");
      }
      return json.data as WorkspaceSetupState;
    },
  });
}
