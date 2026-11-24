import { useAuth } from "@/context/AuthContext";
import { useTeams, useMyTeams, type Team } from "@/hooks/use-api";

/**
 * Returns the teams the current user is allowed to assign work to:
 * - owners/admins: every team in the workspace
 * - editors: only the teams they actually belong to (from /me/teams endpoint)
 * - viewers: empty (they can't create initiatives anyway)
 *
 * Order: matches `teams.orderIndex` (already enforced by useTeams / getUserTeams).
 */
export function useAssignableTeams(): { teams: Team[]; isAdmin: boolean } {
  const { currentWorkspace } = useAuth();
  const { data: allTeamsData } = useTeams(currentWorkspace?.id ?? null);
  const { data: myTeamsData } = useMyTeams(currentWorkspace?.id ?? null);

  const role = currentWorkspace?.role ?? "";
  const isAdmin = role === "owner" || role === "admin";

  if (role === "viewer") return { teams: [], isAdmin: false };
  if (isAdmin) return { teams: allTeamsData?.teams ?? [], isAdmin: true };

  // editors: restrict to their actual team memberships.
  // The shape from /me/teams is a subset of Team - consumers only read
  // id, name, color, isDefault, so the cast is safe at usage time.
  return { teams: (myTeamsData?.teams ?? []) as unknown as Team[], isAdmin: false };
}
