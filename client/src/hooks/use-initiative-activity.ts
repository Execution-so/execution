import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface InitiativeActivityEvent {
  id: string;
  eventType: string;
  actorId: string;
  actorName: string;
  actorAvatarUrl: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export function useInitiativeActivity(workspaceId: string | null, initiativeId: string | null) {
  return useQuery<InitiativeActivityEvent[]>({
    queryKey: [`/api/workspaces/${workspaceId}/strategy-graph/events/timeline/${initiativeId}`],
    enabled: !!workspaceId && !!initiativeId,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/strategy-graph/events/timeline/${initiativeId}`,
      );
      const json = await res.json();
      return json.data ?? [];
    },
  });
}
