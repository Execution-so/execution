/**
 * useStrategyCommits - recent high-signal audit-log entries surfaced as
 * "commits" in the dashboard Strategy Commits card.
 *
 * Backed by GET /api/workspaces/:workspaceId/dashboard/strategy-commits?limit=N.
 * staleTime 120s - recent activity card; ok to be a bit stale, the user
 * can scroll up and refresh if they want.
 *
 * `limit` is clamped server-side to [1, 50]; default 10.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface StrategyCommitAuthor {
  id: string;
  name: string;
  isPace: boolean;
}

export interface StrategyCommit {
  id: string;
  /** First 6 chars of audit_logs.id - rendered as a short "sha". */
  sha: string;
  /** ISO timestamp (server returns Date; JSON-serialised). */
  when: string;
  author: StrategyCommitAuthor;
  title: string;
  /** Human-readable diff summary like "+1 plan" or "+3 KRs". */
  diff: string;
}

export interface StrategyCommitsData {
  commits: StrategyCommit[];
}

export const STRATEGY_COMMITS_QUERY_KEY = "dashboard-strategy-commits" as const;

export interface UseStrategyCommitsArgs {
  workspaceId: string | null | undefined;
  limit?: number;
}

export function useStrategyCommits(args: UseStrategyCommitsArgs) {
  const { workspaceId, limit } = args;
  return useQuery<StrategyCommitsData>({
    queryKey: [STRATEGY_COMMITS_QUERY_KEY, workspaceId, limit ?? null],
    enabled: !!workspaceId,
    staleTime: 120_000,
    queryFn: async () => {
      const qs = limit ? `?limit=${limit}` : "";
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/strategy-commits${qs}`,
      );
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error ?? "Failed to fetch strategy commits");
      }
      return json.data as StrategyCommitsData;
    },
  });
}
