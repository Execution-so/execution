import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface PaceInsight {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export function useInitiativePaceInsight(workspaceId: string | null, initiativeId: string | null) {
  return useQuery<PaceInsight | null>({
    queryKey: [
      `/api/workspaces/${workspaceId}/pulse-insights/by-entity`,
      { entityType: "initiative", entityId: initiativeId },
    ],
    enabled: !!workspaceId && !!initiativeId,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/pulse-insights/by-entity?entityType=initiative&entityId=${initiativeId}`,
      );
      const json = await res.json();
      return json.data ?? null;
    },
  });
}
