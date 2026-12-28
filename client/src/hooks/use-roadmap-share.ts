import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { roadmapsKey } from "@/hooks/use-roadmaps";
import type { RoadmapShareState } from "@shared/roadmaps";

/** The public link of a saved roadmap. The workspace id is in the path, so apiRequest is enough. */
export function useRoadmapShare(workspaceId: string, roadmapId: string) {
  const qc = useQueryClient();
  const url = `/api/workspaces/${workspaceId}/roadmaps/${roadmapId}/share`;
  const key = ["roadmap-share", workspaceId, roadmapId] as const;
  const state = useQuery<RoadmapShareState>({
    queryKey: key,
    enabled: !!workspaceId && !!roadmapId,
    queryFn: async () => ((await (await apiRequest("GET", url)).json()) as { data: RoadmapShareState }).data,
  });
  // The share state and the list's Shared tag both change with every turn on or off.
  const done = () =>
    Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: roadmapsKey(workspaceId) })]);
  const on = useMutation({
    mutationFn: async (review: { stamp: string; includeDrafts: boolean }) => ((await (await apiRequest("POST", url, review)).json()) as { data: { token: string } }).data,
    // Not awaited: the dialog shows the link the moment the POST answers, the refetch catches up behind it.
    onSuccess: () => void done(),
  });
  const off = useMutation({
    mutationFn: async () => void (await apiRequest("DELETE", url)),
    onSuccess: done,
  });
  return { state: state.data, turnOn: on.mutateAsync, turnOff: off.mutateAsync };
}
