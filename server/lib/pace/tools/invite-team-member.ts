import type { PaceTool } from "./types";
import {
  INVITABLE_ROLES,
  performInviteTeamMember,
  type PerformInviteTeamMemberInput,
  type PerformInviteTeamMemberOutput,
} from "../handlers/invite-team-member-handler";

export const inviteTeamMemberTool: PaceTool<
  PerformInviteTeamMemberInput,
  PerformInviteTeamMemberOutput
> = {
  name: "invite_team_member",
  description:
    "Invite someone to this workspace by email. Sends them an invitation email immediately — do NOT ask 'does " +
    "this look right?' before calling. If the user mentions a team (e.g. 'add them to engineering'), match it " +
    "to the closest team in TEAMS IN THIS WORKSPACE and include the teamId. Default role is 'editor'. " +
    "If the email is already a workspace member, the call returns { status: 'already_member' } — surface that " +
    "to the user instead of pretending the invite was sent.",
  parallelSafe: false, // writes + sends external email
  inputSchema: {
    type: "object",
    properties: {
      email: {
        type: "string",
        description: "Invitee email address. Case-insensitive.",
      },
      role: {
        type: "string",
        // The handler's own list, so the model is never offered a role the handler refuses.
        enum: INVITABLE_ROLES,
        description: "Workspace role. Defaults to 'editor' if omitted. Nobody can be invited as an owner.",
      },
      teamId: {
        type: "string",
        description:
          "Optional team UUID. When supplied, the invitee is auto-added to this team on accept. Pull from TEAMS IN THIS WORKSPACE — never invent.",
      },
    },
    required: ["email"],
  },
  handler: performInviteTeamMember,
};
