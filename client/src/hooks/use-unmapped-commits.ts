import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export interface UnmappedCommitItem {
  id: string;
  sha: string | null;
  repo: string;
  branch: string | null;
  message: string;
  authorLogin: string | null;
  authorAvatarUrl: string | null;
  commitUrl: string | null;
  createdAt: string;
}

export interface UnmappedCommitsPayload {
  items: UnmappedCommitItem[];
  count: number;
  hasInstallation: boolean;
  totalRecentCommits: number;
}

export const UNMAPPED_COMMITS_KEY = "unmapped-commits" as const;

export function useUnmappedCommits(limit = 5) {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id;
  return useQuery<UnmappedCommitsPayload>({
    queryKey: [UNMAPPED_COMMITS_KEY, wsId, limit],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${wsId}/dashboard/unmapped-commits?limit=${limit}`,
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "Failed to fetch unmapped commits");
      return json.data as UnmappedCommitsPayload;
    },
    enabled: !!wsId,
    staleTime: 60_000,
  });
}
