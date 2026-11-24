import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export interface SearchIndex {
  initiatives: Array<{ id: string; title: string }>;
  plans: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string; color: string | null }>;
  truncated: { initiatives: boolean; plans: boolean; teams: boolean };
}

export interface SearchIndexResponse {
  success: boolean;
  data: SearchIndex;
}

export const SEARCH_INDEX_KEY = "search-index" as const;

/**
 * Lightweight (titles-only) index of the workspace's initiatives, plans, and
 * teams for the ⌘K command palette. `enabled` should be the palette's `open`
 * state so we don't fetch until the user invokes it.
 */
export function useSearchIndex(enabled: boolean) {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  return useQuery<SearchIndexResponse>({
    queryKey: [SEARCH_INDEX_KEY, wsId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${wsId}/search-index`);
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch search index");
      }
      return json as SearchIndexResponse;
    },
    enabled: !!wsId && enabled,
    staleTime: 5 * 60 * 1000, // 5 min - entity titles rarely change
  });
}
