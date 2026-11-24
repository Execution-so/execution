import { getWorkspaceMember, getWorkspace, getUser, getUserTeams, getWorkspaceKeyResultsWithContext } from "../../storage";
import { JOINER_WELCOME_DAYS, type JoinerWelcome } from "@shared/joiner-welcome";

const DAY = 24 * 60 * 60 * 1000;

/**
 * What the welcome card on Momentum says to someone who joined a workspace
 * somebody else made: their team and the Key Results they own there. Rows
 * only, no model. An owner, a member with no join date (the creator of a
 * workspace has none) and anyone who joined over 14 days ago get
 * `{ show: false }`, and nothing else is read for them.
 */
export async function getJoinerWelcome(workspaceId: string, userId: string, now = new Date()): Promise<JoinerWelcome> {
  const member = await getWorkspaceMember(workspaceId, userId);
  if (
    !member ||
    member.role === "owner" ||
    !member.joinedAt ||
    now.getTime() - member.joinedAt.getTime() > JOINER_WELCOME_DAYS * DAY
  ) {
    return { show: false };
  }

  // ponytail: this loops the workspace's plans and objectives. A scoped query
  // on key_results.owner_id if a workspace's Key Results outgrow it.
  const [workspace, inviter, teamRows, keyResults] = await Promise.all([
    getWorkspace(workspaceId),
    member.invitedByUserId ? getUser(member.invitedByUserId) : undefined,
    getUserTeams(userId, workspaceId),
    getWorkspaceKeyResultsWithContext(workspaceId),
  ]);
  const owned = keyResults.filter((kr) => kr.ownerId === userId);

  return {
    show: true,
    role: member.role,
    workspaceName: workspace?.name ?? "",
    invitedBy: inviter?.fullName ?? null,
    teams: teamRows.map((row) => row.team.name),
    keyResultCount: owned.length,
    keyResults: owned.slice(0, 3).map((kr) => ({
      id: kr.id,
      title: kr.title,
      planId: kr.planId,
      planName: kr.planName,
      status: kr.status ?? "not_started",
    })),
  };
}
