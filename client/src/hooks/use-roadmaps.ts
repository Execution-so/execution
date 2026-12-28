import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import type { RoadmapConfig, RoadmapList, SavedRoadmap } from "@shared/roadmaps";

export type { RoadmapConfig, RoadmapList, SavedRoadmap };

/** Saved roadmaps (server/routes/roadmaps.ts). The workspace id is in the path, so apiRequest is enough. */
const THIRTY_S = 30 * 1000;
const PAGE = 100;

export const roadmapsKey = (workspaceId: string) => ["roadmaps", workspaceId] as const;
export const roadmapKey = (workspaceId: string, id: string) => ["roadmaps", workspaceId, id] as const;

const base = (workspaceId: string) => `/api/workspaces/${workspaceId}/roadmaps`;
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;

function useWs() {
  const { currentWorkspace } = useAuth();
  return currentWorkspace?.id ?? "";
}

export function useRoadmaps() {
  const workspaceId = useWs();
  return useInfiniteQuery<RoadmapList>({
    queryKey: roadmapsKey(workspaceId),
    enabled: !!workspaceId,
    staleTime: THIRTY_S,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      data<RoadmapList>(await apiRequest("GET", `${base(workspaceId)}?limit=${PAGE}&offset=${pageParam}`)),
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.roadmaps.length, 0);
      return loaded < pages[0].total ? loaded : undefined;
    },
  });
}

export function useRoadmap(id: string) {
  const workspaceId = useWs();
  return useQuery<SavedRoadmap, Error & { status?: number }>({
    queryKey: roadmapKey(workspaceId, id),
    enabled: !!workspaceId && !!id,
    staleTime: THIRTY_S,
    retry: false,
    queryFn: async () => {
      try {
        return await data<SavedRoadmap>(await apiRequest("GET", `${base(workspaceId)}/${id}`));
      } catch (e) {
        // apiRequest throws "404: message"; expose the code as `status`.
        const status = Number(/^(\d{3}):/.exec((e as Error).message)?.[1]) || undefined;
        throw Object.assign(e as Error, { status });
      }
    },
  });
}

function useInvalidating<V, R = void>(fn: (workspaceId: string, v: V) => Promise<R>) {
  const workspaceId = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(workspaceId, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: roadmapsKey(workspaceId) }),
  });
}

export const useCreateRoadmap = () =>
  useInvalidating(async (ws, v: { name: string; viewType: SavedRoadmap["viewType"]; config?: Partial<RoadmapConfig> }) =>
    data<SavedRoadmap>(await apiRequest("POST", base(ws), { name: v.name, viewType: v.viewType, config: v.config })),
  );

export function useRenameRoadmap() {
  const workspaceId = useWs();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; name: string }) =>
      data<SavedRoadmap>(await apiRequest("PATCH", `${base(workspaceId)}/${v.id}`, { name: v.name })),
    onSuccess: (saved) => putRoadmapView(qc, workspaceId, saved),
  });
}

export const useDuplicateRoadmap = () =>
  useInvalidating(async (ws, id: string) => data<SavedRoadmap>(await apiRequest("POST", `${base(ws)}/${id}/duplicate`)));

export const useDeleteRoadmap = () =>
  useInvalidating(async (ws, id: string) => {
    await apiRequest("DELETE", `${base(ws)}/${id}`);
  });

/** PATCH config is a full replacement, so always send the whole config. useRoadmapAutosave is the only caller. */
export async function patchRoadmapConfig(workspaceId: string, id: string, config: RoadmapConfig, revision: number) {
  return data<SavedRoadmap>(await apiRequest("PATCH", `${base(workspaceId)}/${id}`, { config, revision }));
}

/**
 * Write a saved roadmap into every cached copy of it: the page may read it under
 * its id or under "default" (the built-in), then refresh the list.
 */
export function putRoadmapView(qc: QueryClient, workspaceId: string, saved: SavedRoadmap) {
  qc.setQueriesData({ queryKey: roadmapsKey(workspaceId) }, (old: unknown) =>
    (old as SavedRoadmap | undefined)?.id === saved.id ? saved : old,
  );
  return qc.invalidateQueries({ queryKey: roadmapsKey(workspaceId), exact: true });
}
