import { useQuery } from "@tanstack/react-query";
import { dataQueryFn } from "@/lib/queryClient";
import type { JoinerWelcome } from "@shared/joiner-welcome";

/** The joiner's welcome card on Momentum: GET /api/workspaces/:workspaceId/me/welcome. */
export function useJoinerWelcome(workspaceId: string | null) {
  return useQuery<JoinerWelcome>({
    queryKey: [`/api/workspaces/${workspaceId}/me/welcome`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
    staleTime: 5 * 60 * 1000,
  });
}
