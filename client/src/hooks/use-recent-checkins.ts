import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Workspace-wide recent KR check-ins (top 10, last 30 days) for the
 * `RecentCheckinsCard` on the Momentum dashboard. Mirrors the server
 * `WorkspaceRecentCheckinRow` shape (see `storage.ts`).
 */

export interface RecentCheckinRow {
  id: string;
  krTitle: string;
  teamName: string | null;
  ownerName: string | null;
  newValue: string;
  target: string | null;
  status: string | null;
  /** ISO timestamp; the consumer formats relative ("2h ago") to keep the
   *  card's `when` prop short. */
  createdAt: string;
}

export function useRecentCheckins(workspaceId: string | null) {
  return useQuery<RecentCheckinRow[]>({
    queryKey: ["recent-checkins", workspaceId],
    enabled: !!workspaceId,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/recent-checkins`
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch recent check-ins");
      }
      return json.data as RecentCheckinRow[];
    },
  });
}
