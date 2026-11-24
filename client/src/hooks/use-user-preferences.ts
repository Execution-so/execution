import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export type UserFeaturePreferences = {
  showAllRoadmapDependencies?: boolean;
  roadmapRightClickHintSeen?: boolean;
  /** Pace's where we left off card on /pace, turned off by its Don't show this again. */
  paceWhereWereWeOff?: boolean;
};

/**
 * Reads the user's jsonb feature-flag preferences from the server.
 * Backed by `users.preferences` (C-2c roadmap interactivity column).
 */
export function useUserPreferences() {
  return useQuery<UserFeaturePreferences>({
    queryKey: ["userFeaturePreferences"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/users/me/preferences");
      return ((await res.json()) as { data: UserFeaturePreferences }).data;
    },
    staleTime: 60_000,
  });
}

/**
 * Merges a partial patch into the user's jsonb feature-flag preferences.
 * PATCHes to `/api/users/me/preferences/feature-flags` (distinct sub-path from
 * the flat-column PATCH /api/users/me/preferences that handles density/view/etc).
 */
export function useSetUserPreference() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<UserFeaturePreferences>) => {
      const res = await apiRequest(
        "PATCH",
        "/api/users/me/preferences/feature-flags",
        patch,
      );
      return ((await res.json()) as { data: UserFeaturePreferences }).data;
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["userFeaturePreferences"] }),
  });
}
