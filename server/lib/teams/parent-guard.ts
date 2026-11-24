import type { Team } from "@shared/schema";

type TeamNode = Pick<Team, "id" | "parentTeamId">;

/**
 * Why a team cannot take `parentTeamId` as its parent, or null when it can.
 * `teams` is the workspace's own team list, so a parent from another
 * workspace reads as "not found". `teamId` is null on create.
 * Review L37: parent_team_id has no cycle guard at the DB level.
 * ponytail: an in-memory walk; a DB trigger would also cover concurrent edits.
 */
export function teamParentError(
  teams: TeamNode[],
  teamId: string | null,
  parentTeamId: string,
): string | null {
  const byId = new Map(teams.map((t) => [t.id, t]));
  if (!byId.has(parentTeamId)) return "Parent team not found";
  if (teamId === null) return null;
  let cur: string | null = parentTeamId;
  for (let steps = 0; cur && steps <= teams.length; steps++) {
    if (cur === teamId) {
      return "A team cannot be its own parent or sit under one of its sub-teams";
    }
    cur = byId.get(cur)?.parentTeamId ?? null;
  }
  return null;
}
