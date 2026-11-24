import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../../db";
import { users, userInvitations } from "@shared/schema";
import { BRAND } from "@shared/brand";
import {
  getWorkspaceMembers,
  getWorkspace,
  createAuditLog,
} from "../../../storage";
import { generateInvitationToken, getInvitationExpiry } from "../../auth";
import { sendEmail, isEmailConfigured } from "../../email";
import { renderInvitationEmail } from "../../email-templates";
import { isTeamInWorkspace } from "../../teams/team-access";
import { hasWorkspaceRole } from "../../teams/workspace-role";
import type { ToolContext } from "../tools/types";

export type WorkspaceRole = "owner" | "admin" | "editor" | "viewer";

/** The roles POST /members/invite accepts. "owner" is not one of them. */
export const INVITABLE_ROLES: WorkspaceRole[] = ["admin", "editor", "viewer"];

export interface PerformInviteTeamMemberInput {
  email: string;
  role?: WorkspaceRole;
  teamId?: string;
}

export type PerformInviteTeamMemberOutput =
  | {
      status: "invited";
      invitationId: string;
      summary: string;
    }
  | {
      status: "already_member";
      summary: string;
    };

/**
 * Invites a user to the workspace via email.
 *
 * Migrated from the INVITE_TEAM_MEMBER branch in pulse.ts (~lines 1338-1408
 * pre-migration). Behavior parity:
 *  - case-insensitive email lookup
 *  - skip with `already_member` if the email is already a workspace member
 *  - default role = "editor"
 *  - teamAssignments JSON written only if teamId supplied
 *  - send invitation email (Resend) + audit log
 *  - getWorkspace miss falls back to "a workspace" in email copy (legacy parity)
 *
 * The same rules as POST /:workspaceId/members/invite, enforced here because
 * the chat routes take any member and the input is the model's:
 *  - only an owner or admin invites (requireAdmin)
 *  - nobody is invited as an owner (inviteUserSchema has no such role)
 *  - only an owner invites an admin
 *  - the address must be an email address
 *  - a team must be a team of this workspace; another workspace's team reads
 *    the same as one that does not exist
 */
export async function performInviteTeamMember(
  input: PerformInviteTeamMemberInput,
  ctx: ToolContext,
): Promise<PerformInviteTeamMemberOutput> {
  if (!hasWorkspaceRole(ctx.userRole, "admin")) {
    throw new Error(
      "Only a workspace owner or admin can invite people. This member cannot, so no invitation was created.",
    );
  }
  const role: WorkspaceRole = input.role ?? "editor";
  if (!INVITABLE_ROLES.includes(role)) {
    throw new Error(
      "An invitation can be for an admin, an editor or a viewer. Nobody can be invited as an owner.",
    );
  }
  // Only an owner makes admins (PATCH /members/:userId/role); an invite is the same.
  if (role === "admin" && ctx.userRole !== "owner") {
    throw new Error(
      "Only the workspace owner can invite an admin. Invite this person as an editor or a viewer, and the owner can make them an admin later.",
    );
  }
  const parsedEmail = z.string().email().safeParse(input.email);
  if (!parsedEmail.success) {
    throw new Error(`"${input.email}" is not an email address, so no invitation was created.`);
  }
  const email = parsedEmail.data.toLowerCase();
  const teamId = input.teamId ?? null;
  if (teamId && !(await isTeamInWorkspace(teamId, ctx.workspaceId))) {
    throw new Error(
      "I couldn't find that team in this workspace, so no invitation was created. Use a team id from TEAMS IN THIS WORKSPACE.",
    );
  }

  const existingUserRows = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  const existingUser = existingUserRows[0];

  if (existingUser) {
    const members = await getWorkspaceMembers(ctx.workspaceId);
    const alreadyMember = members.some(
      (m: any) => m.user?.email?.toLowerCase() === email,
    );
    if (alreadyMember) {
      return {
        status: "already_member",
        summary: `${email} is already a member of this workspace.`,
      };
    }
  }

  const teamAssignments = teamId
    ? JSON.stringify([{ teamId, role: "editor" }])
    : null;

  const [invitation] = await db
    .insert(userInvitations)
    .values({
      workspaceId: ctx.workspaceId,
      email,
      role,
      invitedByUserId: ctx.userId,
      invitationToken: generateInvitationToken(),
      expiresAt: getInvitationExpiry(),
      teamAssignments,
    })
    .returning();

  const appUrl = process.env.APP_URL || BRAND.url;
  const ws = await getWorkspace(ctx.workspaceId);
  const workspaceName = ws?.name || "a workspace";

  const acceptUrl = `${appUrl}/invitations/${invitation.invitationToken}`;
  await sendEmail(
    email,
    `You're invited to join ${workspaceName} on ${BRAND.name}`,
    renderInvitationEmail({
      inviterName: ctx.userFullName || ctx.userEmail || "A teammate",
      workspaceName,
      role,
      acceptUrl,
    }),
    { link: acceptUrl },
  );

  await createAuditLog({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    action: "user_invited",
    metadata: { email, role, teamId },
  });

  const who = `${email} as ${role}${teamId ? ` (team: ${teamId})` : ""}`;
  return {
    status: "invited",
    invitationId: invitation.id,
    // "Sent" would be false with no email on this server: the inviter gets the link to pass on.
    summary: isEmailConfigured()
      ? `Invitation sent to ${who}.`
      : `Invitation created for ${who}. This server has no email set up, so nothing was sent. Give the user this link to pass on: ${acceptUrl}`,
  };
}
