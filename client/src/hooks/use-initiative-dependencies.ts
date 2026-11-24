import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Shape returned by GET /api/workspaces/:workspaceId/initiative-dependencies.
 *
 * fromInitiativeId "blocks" toInitiativeId.
 * Read as: "toInitiativeId is blocked by fromInitiativeId".
 */
export interface InitiativeDependency {
  id: string;
  workspaceId: string;
  fromInitiativeId: string;
  toInitiativeId: string;
  createdAt: string;
}

/**
 * Fetch all initiative dependency edges in the workspace.
 *
 * Cache key uses the URL string directly (matching the use-api.ts convention).
 * staleTime: 30s - dependency graphs change infrequently but need to reflect
 * edits quickly when the picker is open.
 */
export function useInitiativeDependencies(workspaceId: string | null) {
  return useQuery<InitiativeDependency[]>({
    queryKey: [`/api/workspaces/${workspaceId}/initiative-dependencies`],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/initiative-dependencies`,
      );
      return ((await res.json()) as { data: InitiativeDependency[] }).data;
    },
    staleTime: 30_000,
    enabled: !!workspaceId,
  });
}

/**
 * Optimistically create a dependency edge: fromInitiativeId → toInitiativeId.
 * On error, rolls back to the previous cache state.
 */
export function useCreateInitiativeDependency(workspaceId: string) {
  const qc = useQueryClient();
  const cacheKey = [`/api/workspaces/${workspaceId}/initiative-dependencies`];

  return useMutation({
    mutationFn: async ({
      fromInitiativeId,
      toInitiativeId,
    }: {
      fromInitiativeId: string;
      toInitiativeId: string;
    }) => {
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/initiatives/${toInitiativeId}/dependencies`,
        { fromInitiativeId },
      );
      return ((await res.json()) as { data: InitiativeDependency }).data;
    },
    onMutate: async ({ fromInitiativeId, toInitiativeId }) => {
      await qc.cancelQueries({ queryKey: cacheKey });
      const previous = qc.getQueryData<InitiativeDependency[]>(cacheKey);
      const optimistic: InitiativeDependency = {
        id: `optimistic-${Date.now()}`,
        workspaceId,
        fromInitiativeId,
        toInitiativeId,
        createdAt: new Date().toISOString(),
      };
      qc.setQueryData<InitiativeDependency[]>(cacheKey, (old) => [
        ...(old ?? []),
        optimistic,
      ]);
      return { previous };
    },
    onError: (_err, _payload, context) => {
      if (context?.previous !== undefined) {
        qc.setQueryData(cacheKey, context.previous);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: cacheKey }),
  });
}

/**
 * Optimistically delete a dependency edge by its ID.
 * On error, rolls back to the previous cache state.
 */
export function useDeleteInitiativeDependency(workspaceId: string) {
  const qc = useQueryClient();
  const cacheKey = [`/api/workspaces/${workspaceId}/initiative-dependencies`];

  return useMutation({
    mutationFn: async ({
      depId,
      toInitiativeId,
    }: {
      depId: string;
      toInitiativeId: string;
    }) => {
      const res = await apiRequest(
        "DELETE",
        `/api/workspaces/${workspaceId}/initiatives/${toInitiativeId}/dependencies/${depId}`,
      );
      return res.json();
    },
    onMutate: async ({ depId }) => {
      await qc.cancelQueries({ queryKey: cacheKey });
      const previous = qc.getQueryData<InitiativeDependency[]>(cacheKey);
      qc.setQueryData<InitiativeDependency[]>(cacheKey, (old) =>
        (old ?? []).filter((d) => d.id !== depId),
      );
      return { previous };
    },
    onError: (_err, _payload, context) => {
      if (context?.previous !== undefined) {
        qc.setQueryData(cacheKey, context.previous);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: cacheKey }),
  });
}
