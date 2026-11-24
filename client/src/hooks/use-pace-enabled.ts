import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/context/AuthContext";

/**
 * Workspace-level Pace toggle. Reads the `paceEnabled` flag off the current
 * workspace (sourced from /api/auth/me, which spreads the full row). Falls
 * back to `true` if the field is absent (back-compat for stale auth fetches
 * before the column shipped).
 */
export function usePaceEnabled(): boolean {
  const { currentWorkspace } = useAuth();
  return (currentWorkspace as { paceEnabled?: boolean } | null)?.paceEnabled ?? true;
}

/**
 * Mutation to flip the workspace-level Pace toggle. On success: refreshUser
 * pulls fresh `paceEnabled`, then a scoped invalidate drops Pace-shaped
 * caches so any open Pace UI re-checks. On error: toast + refreshUser to
 * snap the Switch back to server-truth.
 *
 * Scoped invalidate uses a predicate (NOT tuple keys) because this codebase
 * uses URL-style query keys (e.g. `/api/workspaces/:id/agent-actions`) plus a
 * couple of named keys (`pace-conversations`, `pace-insights-feed`). The
 * substrings below were verified to match real keys in the repo at the time
 * this hook was written.
 */
export function useUpdatePaceEnabled() {
  const { currentWorkspace, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (paceEnabled: boolean) => {
      if (!currentWorkspace?.id) throw new Error("No workspace");
      // apiRequest already throws on non-2xx, so no manual !res.ok branch.
      const res = await apiRequest(
        "PATCH",
        `/api/workspaces/${currentWorkspace.id}/pace-enabled`,
        { paceEnabled },
      );
      return res.json();
    },
    onSuccess: () => {
      refreshUser();
      // Targeted invalidate - only Pace-shaped data needs to drop.
      queryClient.invalidateQueries({
        predicate: (q) => {
          const k = q.queryKey[0];
          return (
            typeof k === "string" &&
            (k.includes("pace-") || k.includes("/agent-actions"))
          );
        },
      });
    },
    onError: () => {
      toast.error("Couldn't save Pace setting - try again");
      // Resync server-truth so the switch snaps back to its real state.
      refreshUser();
    },
  });
}
