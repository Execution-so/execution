import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/context/AuthContext";

export type DashboardDefault = "strategy" | "team" | null;

export interface DashboardPrefs {
  dashboardDefault: DashboardDefault;
  dashboardAttentionSlots: string | null;
}

/**
 * Reads dashboard preferences off the authenticated user object
 * (already fetched via /api/auth/me by AuthContext).
 */
export function useDashboardPrefs(): DashboardPrefs {
  const { user } = useAuth();
  const u = user as (typeof user & Partial<DashboardPrefs>) | null;
  return {
    dashboardDefault: (u?.dashboardDefault ?? null) as DashboardDefault,
    dashboardAttentionSlots: u?.dashboardAttentionSlots ?? null,
  };
}

/**
 * Mutates the dashboard preferences and re-fetches the auth user so
 * AuthContext (which uses useState, not React Query) stays in sync.
 */
export function useUpdateDashboardPrefs() {
  const { refreshUser } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (patch: Partial<DashboardPrefs>) => {
      const res = await apiRequest("PATCH", "/api/auth/me", patch);
      // apiRequest throws on non-2xx via throwIfResNotOk, so reaching here means OK.
      return (await res.json()).data;
    },
    onSuccess: () => {
      refreshUser();
      // Scoped invalidate: only the surfaces whose data depends on which
      // dashboard is the user's home (Pace insights + agent action queues).
      queryClient.invalidateQueries({
        predicate: (q) => {
          const k = q.queryKey[0];
          return typeof k === "string" && (
            k.includes("/dashboard/") ||
            k.includes("/agent-actions")
          );
        },
      });
    },
    onError: () => {
      toast.error("Couldn't save preference - try again");
      // Resync from server-truth so the Select snaps back.
      refreshUser();
    },
  });
}
