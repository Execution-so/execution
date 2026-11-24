import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Workspace-wide upcoming-this-week feed for the `UpcomingCard` on the
 * Momentum dashboard. Returns server-pre-formatted items ready for the
 * component (no client-side adapter needed).
 */
export interface UpcomingItem {
  id: string;
  title: string;
  type: "milestone" | "check-in" | "review";
  when: string;
  teamLabel?: string;
  href: string;
}

export function useUpcoming(workspaceId: string | null) {
  return useQuery<UpcomingItem[]>({
    queryKey: ["upcoming", workspaceId],
    enabled: !!workspaceId,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/upcoming`,
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch upcoming items");
      }
      return json.data.items as UpcomingItem[];
    },
  });
}
