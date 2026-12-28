import { Router, Request, Response } from "express";
import { z } from "zod";
import { BRAND } from "@shared/brand";
import { requireAuth, requireWorkspace, requireAdmin, requireOwner } from "../middleware/auth";
import { isWorkspaceIdLocked } from "../lib/billing/trial-manager";
import {
  getWorkspace,
  getWorkspaceBySlug,
  createWorkspace,
  updateWorkspace,
  getUserWorkspaces,
  clientWorkspace,
  getWorkspaceMembers,
  addWorkspaceMember,
  updateWorkspaceMemberRole,
  removeWorkspaceMember,
  getUser,
  getWorkspaceMember,
  createAuditLog,
  getWorkspaceDashboardData,
  getVelocityHistory,
  getTeamDashboardBreakdown,
  createDefaultTeam,
  addUserToTeam,
  getDefaultTeam,
  getUserByEmail,
  createUser,
  createBetaFeedback,
  getWorkspaceKeyResultsWithContext,
  getWorkspaceKeyResultsForDashboard,
  getUserTeamRole,
  countWorkspaceCheckins,
  hasAnyIntegration,
  countWorkspaceMembers,
  listWorkspacePaceInsightsFeed,
  dismissPaceInsight,
  getLatestActivePaceInsightForEntity,
  listUnmappedCommits,
  getUserTeams,
  hasAnyIntegrationConnected,
  getNewestPlanCreatedAt,
  getRecentlyConnectedIntegration,
  getWorkspaceRecentCheckins,
  getInitiativeLeaderboard,
  type InitiativeLeaderboardMode,
  listDriftFindings,
  getRecentWorkspaceSignals,
} from "../storage";
import { isSignalFabricEnabled } from "../lib/signals/signal-fabric-flag";
import { getJoinerWelcome } from "../lib/onboarding/joiner-welcome";
import { limitQuerySchema, paginateAndCount } from "../lib/dashboard/list-response";
import { computeQuarterHealth } from "../lib/dashboard/quarter-health";
import { computeTeamDashboard } from "../lib/dashboard/team-dashboard";
import { computeForYou } from "../lib/dashboard/for-you";
import { computeActivationSteps } from "../lib/dashboard/activation";
import { getOverdueInitiatives } from "../lib/dashboard/overdue-initiatives";
import { getDashboardMetricSeries } from "../lib/dashboard/metric-snapshot";
import { getWorkspaceUpcoming } from "../lib/upcoming";
import { computeTeamMomentum } from "../lib/dashboard/team-momentum";
import { TeamAccessError, teamIdsInWorkspace, type WorkspaceRole } from "../lib/teams/team-access";
import {
  parseSinceParam,
  clampSince,
  aggregateEvents,
} from "../lib/dashboard/since-last-visit";
import {
  generateSlug,
  generateInvitationToken,
  getInvitationExpiry,
  hashPassword,
  generateAccessToken,
  generateRefreshToken,
  getRefreshTokenExpiry,
  hashRefreshToken,
  sanitizeUser,
} from "../lib/auth";
import { sendEmail, isEmailConfigured } from "../lib/email";
import {
  goalOwnerInviteSubject,
  renderGoalOwnerInviteEmail,
  renderInvitationEmail,
} from "../lib/email-templates";
import {
  claimInvitedKeyResults,
  invitedKeyResultTitles,
  mergeOwned,
  nameKeyResults,
} from "../lib/goal-owner-invite";
import { refreshTokens } from "@shared/schema";
import { db } from "../db";
import {
  userInvitations,
  users,
  strategyEvents,
  initiatives,
  plans,
  teams,
  auditLogs,
} from "@shared/schema";
import { eq, and, gt, gte, asc, desc, sql } from "drizzle-orm";
import { isTimeZone } from "../lib/tasks/cycles";

const APP_URL = process.env.APP_URL || "http://localhost:3000";

/**
 * With no email on this server the admin who made the invite has to pass the
 * link on by hand, so the response carries it. With email it never does.
 */
const linkForAdmin = (acceptUrl: string) => (isEmailConfigured() ? {} : { acceptUrl });

const router = Router();

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const createWorkspaceSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters"),
  timezone: z.string().refine(isTimeZone, "Unknown time zone").optional(),
});

const updateWorkspaceSchema = z.object({
  name: z.string().min(2).optional(),
  avatarUrl: z.string().url().optional().nullable(),
  timezone: z.string().refine(isTimeZone, "Unknown time zone").optional(),
  dateFormat: z.string().optional(),
  defaultPlanningCycle: z.enum(["quarterly", "biannual", "annual", "custom"]).optional(),
  defaultCheckinCadence: z.enum(["weekly", "biweekly", "monthly"]).optional(),
  checkinReminderDay: z.string().optional(),
  checkinReminderTime: z.string().optional(),
});

const inviteUserSchema = z.object({
  email: z.string().email("Invalid email address"),
  role: z.enum(["admin", "editor", "viewer"]).default("editor"),
  teamAssignments: z.array(z.object({
    teamId: z.string().uuid(),
    role: z.enum(["lead", "editor", "viewer"]),
  })).optional(),
  // A goal owner invite: the Key Results this person is named the owner of.
  keyResultIds: z.array(z.string().min(1).max(36)).min(1).max(10).optional(),
});

const updateMemberRoleSchema = z.object({
  role: z.enum(["admin", "editor", "viewer"]),
});

/**
 * The team assignments an accepted invitation applies: the stored ones, minus
 * any team outside the invitation's own workspace. The invite route and Pace's
 * invite tool both check before storing; this is the one place every stored
 * row passes through, including the ones written before they checked.
 */
async function ownTeamAssignments(invitation: {
  workspaceId: string;
  teamAssignments: string | null;
}): Promise<{ teamId: string; role: string }[]> {
  const stored: { teamId: string; role: string }[] = invitation.teamAssignments
    ? JSON.parse(invitation.teamAssignments)
    : [];
  const own = await teamIdsInWorkspace(
    stored.map((a) => a.teamId),
    invitation.workspaceId,
  );
  return stored.filter((a) => own.has(a.teamId));
}

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/workspaces
 * List all workspaces for current user
 */
router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const workspaces = await getUserWorkspaces(req.user!.id);
    res.json({ success: true, data: { workspaces } });
  } catch (error) {
    console.error("Get workspaces error:", error);
    res.status(500).json({ success: false, error: "Failed to get workspaces" });
  }
});

/**
 * POST /api/workspaces
 * Create a new workspace
 */
router.post("/", requireAuth, async (req: Request, res: Response) => {
  try {
    // Restrict workspace creation: only existing Owners or brand-new users (no workspaces)
    const existingWorkspaces = await getUserWorkspaces(req.user!.id);
    if (existingWorkspaces.length > 0) {
      const isOwner = existingWorkspaces.some((w: { role: string }) => w.role === "owner");
      if (!isOwner) {
        return res.status(403).json({
          success: false,
          error: "Only workspace owners can create additional workspaces",
        });
      }
    }

    const validation = createWorkspaceSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        success: false,
        error: "Validation failed",
        details: validation.error.flatten().fieldErrors,
      });
    }

    const { name, timezone } = validation.data;

    // Create workspace
    const workspace = await createWorkspace({
      name,
      slug: generateSlug(name),
      timezone: timezone || "UTC",
    });

    // Add creator as owner
    await addWorkspaceMember({
      workspaceId: workspace.id,
      userId: req.user!.id,
      role: "owner",
      joinedAt: new Date(),
    });

    // Create default "General" team and add creator as lead
    const defaultTeam = await createDefaultTeam(workspace.id);
    await addUserToTeam({
      userId: req.user!.id,
      teamId: defaultTeam.id,
      role: "lead",
      isPrimaryTeam: true,
    });

    // Billing trial, one retry (a trial that never starts locks the workspace).
    // One trial per owner: a later workspace waits for a plan.
    const { startTrial, startsWithTrial } = await import("../lib/billing/trial-manager");
    if (startsWithTrial(existingWorkspaces)) await startTrial(workspace.id);

    // Day-0 dashboard snapshot — best-effort. Without this the workspace
    // waits up to ~24h for its first row (cron runs at 02:00 UTC); see
    // metric-snapshot.ts. Fire-and-forget so a metric-compute failure
    // can't block workspace creation.
    try {
      const { computeAndUpsertSnapshot } = await import(
        "../lib/dashboard/metric-snapshot"
      );
      await computeAndUpsertSnapshot(workspace.id);
    } catch (snapshotErr) {
      console.warn(
        "[Workspace create] Day-0 dashboard snapshot failed (non-fatal):",
        snapshotErr,
      );
    }

    // Audit log
    await createAuditLog({
      workspaceId: workspace.id,
      userId: req.user!.id,
      action: "workspace_created",
      entityType: "workspace",
      entityId: workspace.id,
    });

    // Re-fetch workspace to include trial fields in response
    // The member's view (role, features, locked), as the switcher installs it as the current workspace.
    const mine = (await getUserWorkspaces(req.user!.id)).find((w) => w.id === workspace.id);
    const updatedWorkspace = mine ? null : await getWorkspace(workspace.id);
    res.status(201).json({ success: true, data: { workspace: mine ?? clientWorkspace(updatedWorkspace || workspace) } });
  } catch (error) {
    console.error("Create workspace error:", error);
    res.status(500).json({ success: false, error: "Failed to create workspace" });
  }
});

/**
 * GET /api/workspaces/:workspaceId
 * Get a specific workspace
 */
router.get(
  "/:workspaceId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspace = await getWorkspace(req.workspaceId!);
      if (!workspace) {
        return res.status(404).json({ success: false, error: "Workspace not found" });
      }

      res.json({ success: true, data: { workspace: clientWorkspace(workspace), role: req.workspaceRole } });
    } catch (error) {
      console.error("Get workspace error:", error);
      res.status(500).json({ success: false, error: "Failed to get workspace" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId
 * Update workspace settings
 */
router.patch(
  "/:workspaceId",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const validation = updateWorkspaceSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const workspace = await updateWorkspace(req.workspaceId!, validation.data);
      if (!workspace) {
        return res.status(404).json({ success: false, error: "Workspace not found" });
      }

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "workspace_updated",
        entityType: "workspace",
        entityId: req.workspaceId!,
        metadata: validation.data,
      });

      res.json({ success: true, data: { workspace: clientWorkspace(workspace) } });
    } catch (error) {
      console.error("Update workspace error:", error);
      res.status(500).json({ success: false, error: "Failed to update workspace" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/members
 * List workspace members
 */
router.get(
  "/:workspaceId/members",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const members = await getWorkspaceMembers(req.workspaceId!);
      res.json({
        success: true,
        data: {
          members: members.map((m) => ({
            id: m.member.id,
            userId: m.user.id,
            email: m.user.email,
            fullName: m.user.fullName,
            avatarUrl: m.user.avatarUrl,
            role: m.member.role,
            joinedAt: m.member.joinedAt,
            // Pickers tag agents, and leave removed ones out of new assignments (decision 0015).
            kind: m.user.kind,
            // Pickers need it to keep a removed agent out of new work; a person's is nobody's business.
            status: m.user.kind === "agent" ? m.user.status : undefined,
          })),
        },
      });
    } catch (error) {
      console.error("Get members error:", error);
      res.status(500).json({ success: false, error: "Failed to get members" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/invitations
 * List pending invitations for workspace. Owners and admins only: the rows
 * carry the invitees' addresses.
 */
router.get(
  "/:workspaceId/invitations",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const invitations = await db
        .select()
        .from(userInvitations)
        .where(
          and(
            eq(userInvitations.workspaceId, req.workspaceId!),
            // Only pending (not yet accepted)
          )
        )
        .orderBy(userInvitations.createdAt);

      const pending = invitations.filter((inv) => !inv.acceptedAt);

      res.json({
        success: true,
        data: {
          invitations: pending.map((inv) => ({
            id: inv.id,
            email: inv.email,
            role: inv.role,
            teamAssignments: inv.teamAssignments ? JSON.parse(inv.teamAssignments) : null,
            expired: new Date() > inv.expiresAt,
            expiresAt: inv.expiresAt,
            createdAt: inv.createdAt,
          })),
        },
      });
    } catch (error) {
      console.error("Get invitations error:", error);
      res.status(500).json({ success: false, error: "Failed to get invitations" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/signals?sinceDays=30&source=notion
 * Admin-gated read of recently ingested External Signals Fabric rows.
 * With the fabric flag off (the default) it answers `enabled: false` and no
 * rows. The Integrations page asks on every visit, so a 404 here was a failed
 * request in every admin's console on a server that never turned the flag on.
 */
router.get(
  "/:workspaceId/signals",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      if (!isSignalFabricEnabled()) {
        return res.json({ success: true, enabled: false, data: [] });
      }
      const source = typeof req.query.source === "string" ? req.query.source : undefined;
      const signals = await getRecentWorkspaceSignals(req.workspaceId!, {
        sinceDays: Number(req.query.sinceDays),
        source,
      });
      return res.json({ success: true, data: signals });
    } catch (error) {
      console.error("Failed to load workspace signals:", error);
      return res.status(500).json({ success: false, error: "Failed to load signals" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/invitations/:invitationId
 * Revoke a pending invitation. Admin-only. Hard-deletes the row so the email
 * link stops working immediately.
 */
router.delete(
  "/:workspaceId/invitations/:invitationId",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const invitationId = req.params.invitationId as string;

      const existing = await db
        .select()
        .from(userInvitations)
        .where(
          and(
            eq(userInvitations.id, invitationId),
            eq(userInvitations.workspaceId, workspaceId),
          ),
        )
        .limit(1);

      if (existing.length === 0) {
        return res.status(404).json({ success: false, error: "Invitation not found" });
      }
      if (existing[0].acceptedAt) {
        return res.status(410).json({ success: false, error: "Invitation has already been accepted" });
      }

      await db
        .delete(userInvitations)
        .where(eq(userInvitations.id, invitationId));

      // Eng-review finding 1B (2026-05-03): mirror the member-mutation routes
      // (workspaces.ts:794 PATCH role, :839 DELETE member). Revoking an invite
      // is a security-relevant admin action — log who/what/when.
      await createAuditLog({
        workspaceId,
        userId: req.user!.id,
        action: "invitation_revoked",
        metadata: {
          invitationId,
          email: existing[0].email,
          role: existing[0].role,
        },
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Revoke invitation error:", error);
      res.status(500).json({ success: false, error: "Failed to revoke invitation" });
    }
  },
);

/**
 * POST /api/workspaces/:workspaceId/members/invite
 * Invite a user to the workspace
 */
router.post(
  "/:workspaceId/members/invite",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const validation = inviteUserSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const { email, role, teamAssignments, keyResultIds } = validation.data;

      // Only an owner makes admins (PATCH /members/:userId/role); an invite is the same.
      if (role === "admin" && req.workspaceRole !== "owner") {
        return res.status(403).json({ success: false, error: "Only owner can invite an admin" });
      }

      // A goal owner invite names Key Results. An id from another workspace
      // reads the same as one that does not exist.
      const named = keyResultIds ? await nameKeyResults(req.workspaceId!, keyResultIds) : { owned: [], titles: [] };
      if (!named) {
        return res.status(404).json({ success: false, error: "Key Result not found" });
      }
      const ownsGoals = named.owned.length > 0;
      const audited = ownsGoals ? { keyResultIds: named.owned.map((kr) => kr.keyResultId) } : {};

      // One invitation, two wordings: naming Key Results sends it in the
      // inviter's name, with replies going to them.
      const sendInvite = (workspaceName: string, sentRole: string, acceptUrl: string) => {
        const inviterName = req.user!.fullName || req.user!.email;
        if (ownsGoals) {
          return sendEmail(
            email,
            goalOwnerInviteSubject(inviterName, named.titles),
            renderGoalOwnerInviteEmail({ inviterName, workspaceName, goals: named.titles, acceptUrl }),
            { link: acceptUrl, replyTo: req.user!.email },
          );
        }
        return sendEmail(
          email,
          `You're invited to join ${workspaceName} on ${BRAND.name}`,
          renderInvitationEmail({ inviterName, workspaceName, role: sentRole, acceptUrl }),
          { link: acceptUrl },
        );
      };

      // Every team must be a team of this workspace. Another workspace's team
      // reads the same as one that does not exist.
      if (teamAssignments?.length) {
        const own = await teamIdsInWorkspace(
          teamAssignments.map((a) => a.teamId),
          req.workspaceId!,
        );
        if (teamAssignments.some((a) => !own.has(a.teamId))) {
          return res.status(404).json({ success: false, error: "Team not found" });
        }
      }

      // Check if user is already a member
      const existingUserResult = await db
        .select()
        .from(users)
        .where(eq(users.email, email.toLowerCase()))
        .limit(1);

      if (existingUserResult[0]) {
        const existingMember = await getWorkspaceMember(
          req.workspaceId!,
          existingUserResult[0].id
        );
        if (existingMember) {
          return res.status(409).json({ success: false, error: "User is already a member" });
        }
      }

      // Check for existing pending invitation
      const existingInvite = await db
        .select()
        .from(userInvitations)
        .where(
          and(
            eq(userInvitations.workspaceId, req.workspaceId!),
            eq(userInvitations.email, email.toLowerCase())
          )
        )
        .limit(1);

      // If a pending invitation exists, update it instead of rejecting
      if (existingInvite[0] && !existingInvite[0].acceptedAt) {
        const pending = existingInvite[0];
        // Naming Key Results adds to an invitation that is already out: the
        // role and the teams it carries stay as they were.
        const sentRole = ownsGoals ? pending.role : role;
        const invitation = await db
          .update(userInvitations)
          .set({
            role: sentRole,
            invitedByUserId: req.user!.id,
            invitationToken: generateInvitationToken(),
            teamAssignments: teamAssignments
              ? JSON.stringify(teamAssignments)
              : ownsGoals
                ? pending.teamAssignments
                : null,
            ownedKeyResults: mergeOwned(pending.ownedKeyResults, named.owned),
            expiresAt: getInvitationExpiry(),
          })
          .where(eq(userInvitations.id, pending.id))
          .returning();

        // Send invitation email on resend
        const wsForResend = await getWorkspace(req.workspaceId!);
        const acceptUrl = `${APP_URL}/invitations/${invitation[0].invitationToken}`;
        sendInvite(wsForResend?.name || "a workspace", sentRole, acceptUrl);

        await createAuditLog({
          workspaceId: req.workspaceId!,
          userId: req.user!.id,
          action: "user_invited",
          metadata: { email, role: sentRole, resent: true, ...audited },
        });

        return res.status(200).json({
          success: true,
          data: {
            invitation: {
              id: invitation[0].id,
              email: invitation[0].email,
              role: invitation[0].role,
              expiresAt: invitation[0].expiresAt,
              ...linkForAdmin(acceptUrl),
            },
          },
        });
      }

      // Create new invitation
      const invitation = await db
        .insert(userInvitations)
        .values({
          workspaceId: req.workspaceId!,
          email: email.toLowerCase(),
          role,
          invitedByUserId: req.user!.id,
          invitationToken: generateInvitationToken(),
          teamAssignments: teamAssignments ? JSON.stringify(teamAssignments) : null,
          ownedKeyResults: mergeOwned(null, named.owned),
          expiresAt: getInvitationExpiry(),
        })
        .returning();

      // Send invitation email
      const ws = await getWorkspace(req.workspaceId!);
      const acceptUrl = `${APP_URL}/invitations/${invitation[0].invitationToken}`;
      sendInvite(ws?.name || "a workspace", role, acceptUrl);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "user_invited",
        metadata: { email, role, ...audited },
      });

      res.status(201).json({
        success: true,
        data: {
          invitation: {
            id: invitation[0].id,
            email: invitation[0].email,
            role: invitation[0].role,
            expiresAt: invitation[0].expiresAt,
            ...linkForAdmin(acceptUrl),
          },
        },
      });
    } catch (error) {
      console.error("Invite user error:", error);
      res.status(500).json({ success: false, error: "Failed to invite user" });
    }
  }
);

/**
 * GET /api/workspaces/invitations/:token
 * Get invitation details by token (no auth required - for signup flow)
 */
router.get(
  "/invitations/:token",
  async (req: Request, res: Response) => {
    try {
      const token = req.params.token as string;

      const invitations = await db
        .select()
        .from(userInvitations)
        .where(eq(userInvitations.invitationToken, token))
        .limit(1);

      const invitation = invitations[0];
      if (!invitation) {
        return res.status(404).json({ success: false, error: "Invitation not found" });
      }

      if (invitation.acceptedAt) {
        return res.status(400).json({ success: false, error: "Invitation already accepted" });
      }

      if (new Date() > invitation.expiresAt) {
        return res.status(400).json({ success: false, error: "Invitation expired" });
      }

      const workspace = await getWorkspace(invitation.workspaceId);

      // Check if user already has an account
      const existingUser = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, invitation.email))
        .limit(1);

      res.json({
        success: true,
        data: {
          email: invitation.email,
          role: invitation.role,
          workspaceName: workspace?.name || "a workspace",
          hasAccount: existingUser.length > 0,
          // Titles of the Key Results the invite names this person the owner
          // of. The same titles were in the email that carried this token.
          goals: await invitedKeyResultTitles(invitation),
        },
      });
    } catch (error) {
      console.error("Get invitation error:", error);
      res.status(500).json({ success: false, error: "Failed to get invitation details" });
    }
  }
);

/**
 * POST /api/workspaces/invitations/:token/accept
 * Accept a workspace invitation
 */
router.post(
  "/invitations/:token/accept",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const token = req.params.token as string;

      // Find invitation
      const invitations = await db
        .select()
        .from(userInvitations)
        .where(eq(userInvitations.invitationToken, token))
        .limit(1);

      const invitation = invitations[0];
      if (!invitation) {
        return res.status(404).json({ success: false, error: "Invitation not found" });
      }

      if (invitation.acceptedAt) {
        return res.status(400).json({ success: false, error: "Invitation already accepted" });
      }

      if (new Date() > invitation.expiresAt) {
        return res.status(400).json({ success: false, error: "Invitation expired" });
      }

      // Check if email matches
      if (invitation.email !== req.user!.email.toLowerCase()) {
        return res.status(403).json({
          success: false,
          error: "This invitation was sent to a different email address",
        });
      }

      // A locked workspace (trial ended unpaid) takes no new members (D7), told only to the invited person.
      if (await isWorkspaceIdLocked(invitation.workspaceId)) {
        return res.status(402).json({ success: false, code: "TRIAL_ENDED", error: "This workspace's trial ended. Ask its owner to pick a plan." });
      }

      // Already a member: nothing is written, the role and teams stay as they are.
      if (await getWorkspaceMember(invitation.workspaceId, req.user!.id)) {
        return res.status(409).json({
          success: false,
          error: "You are already a member of this workspace",
          code: "already_member",
        });
      }

      // Add user as member
      await addWorkspaceMember({
        workspaceId: invitation.workspaceId,
        userId: req.user!.id,
        role: invitation.role,
        invitedByUserId: invitation.invitedByUserId,
        joinedAt: new Date(),
      });

      // Add user to teams based on invitation assignments
      const assignments = await ownTeamAssignments(invitation);

      if (assignments.length > 0) {
        // Add to specifically assigned teams
        let isFirst = true;
        for (const assignment of assignments) {
          await addUserToTeam({
            userId: req.user!.id,
            teamId: assignment.teamId,
            role: assignment.role as "lead" | "editor" | "viewer",
            isPrimaryTeam: isFirst,
          });
          isFirst = false;
        }
      } else {
        // Fallback: add to default team
        const defTeam = await getDefaultTeam(invitation.workspaceId);
        if (defTeam) {
          const teamRole = invitation.role === "owner" || invitation.role === "admin" ? "lead" : invitation.role === "editor" ? "editor" : "viewer";
          await addUserToTeam({
            userId: req.user!.id,
            teamId: defTeam.id,
            role: teamRole as "lead" | "editor" | "viewer",
            isPrimaryTeam: true,
          });
        }
      }

      // A goal owner invite: the Key Results it names are theirs now.
      await claimInvitedKeyResults(invitation, req.user!.id);

      // Mark invitation as accepted
      await db
        .update(userInvitations)
        .set({ acceptedAt: new Date() })
        .where(eq(userInvitations.id, invitation.id));

      const workspace = await getWorkspace(invitation.workspaceId);

      res.json({ success: true, data: { workspace: workspace && clientWorkspace(workspace), workspaceId: invitation.workspaceId, role: invitation.role } });
    } catch (error) {
      console.error("Accept invitation error:", error);
      res.status(500).json({ success: false, error: "Failed to accept invitation" });
    }
  }
);

/**
 * POST /api/workspaces/invitations/:token/join
 * One step for someone with no account yet: create it, sign in, accept.
 * An address that already has an account is answered 409 and signs in first.
 */
router.post(
  "/invitations/:token/join",
  async (req: Request, res: Response) => {
    try {
      const token = req.params.token as string;
      const { fullName, password, jobTitle } = req.body;

      // Find invitation
      const invitations = await db
        .select()
        .from(userInvitations)
        .where(eq(userInvitations.invitationToken, token))
        .limit(1);

      const invitation = invitations[0];
      if (!invitation) {
        return res.status(404).json({ success: false, error: "Invitation not found" });
      }
      if (invitation.acceptedAt) {
        return res.status(400).json({ success: false, error: "Invitation already accepted" });
      }
      if (new Date() > invitation.expiresAt) {
        return res.status(400).json({ success: false, error: "Invitation expired" });
      }

      // A locked workspace (trial ended unpaid) takes no new members (D7).
      if (await isWorkspaceIdLocked(invitation.workspaceId)) {
        return res.status(402).json({ success: false, code: "TRIAL_ENDED", error: "This workspace's trial ended. Ask its owner to pick a plan." });
      }

      // An invitation never signs anyone in to an account that already exists.
      // Holding the link does not prove who holds it: a server with no email
      // hands the link to the inviter to pass on, and this route used to answer
      // it with a session for whoever had been invited. That person signs in
      // the usual way, and POST .../accept (which checks the address) adds them.
      if (await getUserByEmail(invitation.email)) {
        return res.status(409).json({
          success: false,
          error: "This email already has an account. Sign in to accept the invitation.",
          code: "account_exists",
        });
      }

      if (typeof fullName !== "string" || fullName.length < 2) {
        return res.status(400).json({ success: false, error: "Full name is required (min 2 characters)" });
      }
      if (typeof password !== "string" || password.length < 8) {
        return res.status(400).json({ success: false, error: "Password is required (min 8 characters)" });
      }

      const user = await createUser({
        email: invitation.email,
        passwordHash: await hashPassword(password),
        fullName,
        jobTitle: jobTitle || null,
        status: "active",
        emailVerified: true, // invitation token proves email ownership
      });

      // Generate tokens
      const accessToken = generateAccessToken({ userId: user.id, email: user.email, sessionEpoch: user.sessionEpoch });
      const refreshToken = generateRefreshToken();

      await db.insert(refreshTokens).values({
        userId: user.id,
        token: hashRefreshToken(refreshToken),
        expiresAt: getRefreshTokenExpiry(),
        sessionEpoch: user.sessionEpoch,
      });

      // Add user as workspace member (the account is new, so it is no member yet)
      await addWorkspaceMember({
        workspaceId: invitation.workspaceId,
        userId: user.id,
        role: invitation.role,
        invitedByUserId: invitation.invitedByUserId,
        joinedAt: new Date(),
      });

      // Add user to teams
      const assignments = await ownTeamAssignments(invitation);

      if (assignments.length > 0) {
        let isFirst = true;
        for (const assignment of assignments) {
          await addUserToTeam({
            userId: user.id,
            teamId: assignment.teamId,
            role: assignment.role as "lead" | "editor" | "viewer",
            isPrimaryTeam: isFirst,
          });
          isFirst = false;
        }
      } else {
        const defTeam = await getDefaultTeam(invitation.workspaceId);
        if (defTeam) {
          const teamRole = invitation.role === "owner" || invitation.role === "admin" ? "lead" : invitation.role === "editor" ? "editor" : "viewer";
          await addUserToTeam({
            userId: user.id,
            teamId: defTeam.id,
            role: teamRole as "lead" | "editor" | "viewer",
            isPrimaryTeam: true,
          });
        }
      }

      // A goal owner invite: the Key Results it names are theirs now.
      await claimInvitedKeyResults(invitation, user.id);

      // Mark invitation as accepted
      await db
        .update(userInvitations)
        .set({ acceptedAt: new Date() })
        .where(eq(userInvitations.id, invitation.id));

      const workspaces = await getUserWorkspaces(user.id);

      res.json({
        success: true,
        data: {
          accessToken,
          refreshToken,
          user: sanitizeUser(user),
          workspaces,
          invitedWorkspaceId: invitation.workspaceId,
        },
      });
    } catch (error) {
      console.error("Join via invitation error:", error);
      res.status(500).json({ success: false, error: "Failed to join workspace" });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/members/:userId
 * Update member role
 */
router.patch(
  "/:workspaceId/members/:userId",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      const validation = updateMemberRoleSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      // Can't change owner's role
      const member = await getWorkspaceMember(req.workspaceId!, userId);
      // An agent is managed under /agents, where removing it also revokes its key.
      if (!member || (await getUser(userId))?.kind === "agent") {
        return res.status(404).json({ success: false, error: "Member not found" });
      }

      if (member.role === "owner") {
        return res.status(403).json({ success: false, error: "Cannot change owner's role" });
      }

      // Only owner can make admins
      if (
        validation.data.role === "admin" &&
        req.workspaceRole !== "owner"
      ) {
        return res.status(403).json({ success: false, error: "Only owner can assign admin role" });
      }

      const updated = await updateWorkspaceMemberRole(
        req.workspaceId!,
        userId,
        validation.data.role
      );

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "member_role_changed",
        metadata: { targetUserId: userId, newRole: validation.data.role },
      });

      res.json({ success: true, data: { member: updated } });
    } catch (error) {
      console.error("Update member role error:", error);
      res.status(500).json({ success: false, error: "Failed to update member role" });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/members/:userId
 * Remove member from workspace
 */
router.delete(
  "/:workspaceId/members/:userId",
  requireAuth,
  requireWorkspace,
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;

      // Can't remove owner
      const member = await getWorkspaceMember(req.workspaceId!, userId);
      // An agent is managed under /agents, where removing it also revokes its key.
      if (!member || (await getUser(userId))?.kind === "agent") {
        return res.status(404).json({ success: false, error: "Member not found" });
      }

      if (member.role === "owner") {
        return res.status(403).json({ success: false, error: "Cannot remove owner" });
      }

      // Only owner can remove admins
      if (member.role === "admin" && req.workspaceRole !== "owner") {
        return res.status(403).json({ success: false, error: "Only owner can remove admins" });
      }

      await removeWorkspaceMember(req.workspaceId!, userId);

      await createAuditLog({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        action: "member_removed",
        metadata: { removedUserId: userId },
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Remove member error:", error);
      res.status(500).json({ success: false, error: "Failed to remove member" });
    }
  }
);

// ============================================================================
// DASHBOARD & VELOCITY ROUTES
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/dashboard/stats
 * Get dashboard statistics including velocity, insights, at-risk KRs, blocked initiatives
 */
router.get(
  "/:workspaceId/dashboard/stats",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const data = await getWorkspaceDashboardData(req.workspaceId!);
      res.json({ success: true, data: data });
    } catch (error) {
      console.error("Get dashboard stats error:", error);
      res.status(500).json({ success: false, error: "Failed to get dashboard stats" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/overdue-initiatives
 * Top-N overdue active initiatives + total count. Leadership signal:
 * surfaces plan-vs-reality (did we miss the date) separately from drift
 * radar (is anyone working on this).
 */
router.get(
  "/:workspaceId/dashboard/overdue-initiatives",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const data = await getOverdueInitiatives(req.workspaceId!);
      // Envelope-shaped to match `useAttentionSlot` and the rest of the
      // /dashboard/* routes. The legacy hook (`useOverdueInitiatives`) was
      // updated in lockstep.
      res.json({ success: true, data });
    } catch (error) {
      console.error("Get overdue initiatives error:", error);
      res.status(500).json({ success: false, error: "Failed to get overdue initiatives" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/drift-score
 * Workspace-wide composite drift score for the AttentionStrip `drift_score`
 * slot. Returns the average score across all currently-open findings, with
 * the top-severity finding as `items[0]` so the slot preview text reads
 * usefully. Envelope-shaped per `useAttentionSlot` contract.
 */
router.get(
  "/:workspaceId/dashboard/drift-score",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const findings = await listDriftFindings(req.workspaceId!);
      if (findings.length === 0) {
        return res.json({ success: true, data: { items: [], count: 0 } });
      }
      // Top-severity finding first (high > medium > low) so the slot preview
      // surfaces the worst current signal. Ties broken by score DESC.
      const sevRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
      const sorted = [...findings].sort((a, b) => {
        const sDiff = (sevRank[b.severity] ?? 0) - (sevRank[a.severity] ?? 0);
        if (sDiff !== 0) return sDiff;
        return Number(b.driftScore) - Number(a.driftScore);
      });
      const avgScore = Math.round(
        findings.reduce((acc: number, f: { driftScore: unknown }) => acc + Number(f.driftScore || 0), 0) /
          findings.length
      );
      return res.json({
        success: true,
        data: { items: [sorted[0]], count: avgScore },
      });
    } catch (err) {
      console.error("[dashboard] drift-score error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to compute drift score" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/shipped-this-week
 * Initiatives whose status changed to `completed` in the trailing 7 days.
 * Sources from audit_logs (DISTINCT on entity_id) to align with the
 * computeShippedThisWeekCount snapshot helper (D9/D10). Editing an old
 * completed initiative no longer counts as "shipped this week" — only a
 * status→completed event in the window does. Envelope-shaped.
 */
router.get(
  "/:workspaceId/dashboard/shipped-this-week",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);
      // SELECT the initiatives whose audit_log shows a status->completed event
      // in the trailing 7 days. DISTINCT on initiative id (multiple status
      // changes in the window count as one shipped item).
      const rows = await db
        .selectDistinct({
          id: initiatives.id,
          title: initiatives.title,
          ownerId: initiatives.ownerId,
          updatedAt: initiatives.updatedAt,
        })
        .from(auditLogs)
        .innerJoin(initiatives, eq(initiatives.id, auditLogs.entityId))
        .where(
          and(
            eq(auditLogs.workspaceId, req.workspaceId!),
            eq(auditLogs.entityType, "initiative"),
            eq(auditLogs.action, "initiative_updated"),
            sql`${auditLogs.metadata} ->> 'status' = 'completed'`,
            gte(auditLogs.createdAt, sevenDaysAgo)
          )
        )
        .orderBy(desc(initiatives.updatedAt))
        .limit(10);
      return res.json({
        success: true,
        data: { items: rows, count: rows.length },
      });
    } catch (err) {
      console.error("[dashboard] shipped-this-week error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load shipped initiatives" });
    }
  }
);

const DRIFT_TREND_PERIODS = { "7d": 7, "30d": 30, "90d": 90 } as const;
type DriftTrendPeriodKey = keyof typeof DRIFT_TREND_PERIODS;

function severityFromScore(score: number): "LOW" | "MEDIUM" | "HIGH" {
  if (score >= 70) return "HIGH";
  if (score >= 40) return "MEDIUM";
  return "LOW";
}

function computePeriodDelta(series: number[]): number {
  const n = series.length;
  if (n < 2) return 0;
  const mid = Math.floor(n / 2);
  const prior = series.slice(0, mid);
  const recent = series.slice(mid);
  const priorAvg = prior.reduce((a, b) => a + b, 0) / prior.length;
  const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
  if (priorAvg === 0) return 0;
  return Math.round(((recentAvg - priorAvg) / priorAvg) * 100);
}

/**
 * GET /api/workspaces/:workspaceId/dashboard/drift-trend?period=7d|30d|90d
 * Spec §8.1.
 *
 * D1 / eng review: when EVERY snapshot in the window has driftScoreAvg=null
 * (no drift findings ever — free tier or no integrations connected), we
 * return series=[], score=null, severity=null so the frontend can render
 * a "Drift radar inactive" state instead of a misleading flat-zero chart.
 */
router.get(
  "/:workspaceId/dashboard/drift-trend",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const period = String(req.query.period ?? "") as DriftTrendPeriodKey;
      if (!(period in DRIFT_TREND_PERIODS)) {
        return res.status(400).json({ success: false, error: "period must be one of 7d, 30d, 90d" });
      }
      const days = DRIFT_TREND_PERIODS[period];
      const rows = await getDashboardMetricSeries(req.workspaceId!, days);
      // Filter out null-drift rows — series carries only real samples. Delta +
      // severity are computed from non-null values to avoid the
      // zero-coercion misleading the math.
      const series: number[] = [];
      for (const r of rows) {
        if (r.driftScoreAvg !== null && r.driftScoreAvg !== undefined) {
          series.push(r.driftScoreAvg);
        }
      }
      if (series.length === 0) {
        return res.json({
          success: true,
          data: { series: [], score: null, severity: null, delta: 0, sampleCount: 0 },
        });
      }
      const score = series[series.length - 1];
      const severity = severityFromScore(score);
      const delta = computePeriodDelta(series);
      return res.json({
        success: true,
        data: { series, score, severity, delta, sampleCount: series.length },
      });
    } catch (err) {
      console.error("[dashboard] drift-trend error", err);
      return res.status(500).json({ success: false, error: "Failed to load drift trend" });
    }
  }
);

const SPARKLINE_METRICS = {
  drift_score: "driftScoreAvg",
  velocity_blockers: "velocityBlockersCount",
  on_track_krs: "onTrackKrsCount",
  shipped_this_week: "shippedThisWeekCount",
} as const;
type SparklineMetric = keyof typeof SPARKLINE_METRICS;

/**
 * GET /api/workspaces/:workspaceId/dashboard/metric-sparkline?metric=...&days=14
 * Spec §8.2.
 */
router.get(
  "/:workspaceId/dashboard/metric-sparkline",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const metric = String(req.query.metric ?? "") as SparklineMetric;
      if (!(metric in SPARKLINE_METRICS)) {
        return res.status(400).json({
          success: false,
          error: "metric must be one of drift_score, velocity_blockers, on_track_krs, shipped_this_week",
        });
      }
      const rawDays = Number(req.query.days ?? 14);
      const days = Math.min(30, Math.max(1, Number.isFinite(rawDays) ? Math.floor(rawDays) : 14));
      const rows = await getDashboardMetricSeries(req.workspaceId!, days);
      const column = SPARKLINE_METRICS[metric];
      const series = rows.map((r) => {
        const v = (r as unknown as Record<string, number | null>)[column];
        return v ?? 0;
      });
      return res.json({ success: true, data: { series } });
    } catch (err) {
      console.error("[dashboard] metric-sparkline error", err);
      return res.status(500).json({ success: false, error: "Failed to load metric sparkline" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/team-breakdown
 * Get per-team dashboard breakdown with pathways and time-to-impact
 */
router.get(
  "/:workspaceId/dashboard/team-breakdown",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const teamId = typeof req.query.teamId === "string" ? req.query.teamId : undefined;
      const data = await getTeamDashboardBreakdown(req.workspaceId!, teamId);
      res.json({ success: true, data: data });
    } catch (error) {
      console.error("Get team dashboard breakdown error:", error);
      res.status(500).json({ success: false, error: "Failed to get team dashboard breakdown" });
    }
  }
);


/**
 * GET /api/workspaces/:workspaceId/momentum/since-last-visit?since=ISOZ
 * Returns aggregate strategy_event counts since the given timestamp,
 * clamped to the last 30 days for query bounds. Drives the Monday-morning
 * "Since Friday: 1 KR slipped, 2 commits landed..." strip on Momentum.
 */
router.get(
  "/:workspaceId/momentum/since-last-visit",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const parsed = parseSinceParam(req.query.since);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, error: parsed.error });
    }

    const now = new Date();
    const { clamped, since } = clampSince(parsed.since, now);

    try {
      const rows = await db
        .select({ eventType: strategyEvents.eventType })
        .from(strategyEvents)
        .where(
          and(
            eq(strategyEvents.workspaceId, req.workspaceId!),
            gt(strategyEvents.createdAt, since),
          ),
        );

      const counts = aggregateEvents(rows);

      return res.json({
        success: true,
        data: {
          clamped,
          since: since.toISOString(),
          counts,
        },
      });
    } catch (error) {
      console.error("[momentum] since-last-visit error", error);
      // Per plan failure mode: query timeout → 200 with empty data; strip stays hidden.
      return res.json({
        success: true,
        data: { clamped, since: since.toISOString(), counts: {} },
      });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/quarter-health
 * Get quarter health forecast rows for all active plans in the workspace.
 * Returns { success: true, data: { items: QuarterHealthRow[] } }
 */
router.get(
  "/:workspaceId/dashboard/quarter-health",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const rows = await computeQuarterHealth(req.workspaceId!);
      return res.json({ success: true, data: { items: rows } });
    } catch (err: any) {
      console.error("[dashboard] quarter-health error", err);
      return res.status(500).json({ success: false, error: "Failed to compute quarter health" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/team/:teamId
 * Consolidated team dashboard data (header, KRs, initiative counts, drift, activity, velocity).
 * Returns { success: true, data: TeamDashboardData }
 */
router.get(
  "/:workspaceId/dashboard/team/:teamId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const teamId = req.params.teamId;
      if (!teamId || typeof teamId !== "string") {
        return res.status(400).json({ success: false, error: "Invalid teamId" });
      }

      // Access control: owners/admins allowed on any team; otherwise require team membership.
      const isWorkspaceAdmin =
        req.workspaceRole === "owner" || req.workspaceRole === "admin";
      if (!isWorkspaceAdmin) {
        const teamRole = req.user ? await getUserTeamRole(req.user.id, teamId) : null;
        if (!teamRole) {
          return res
            .status(403)
            .json({ success: false, error: "Not a member of this team" });
        }
      }

      const data = await computeTeamDashboard(req.workspaceId!, teamId, req.user?.id);
      return res.json({ success: true, data });
    } catch (err: any) {
      if (err instanceof Error && err.message.includes("not found")) {
        return res.status(404).json({ success: false, error: err.message });
      }
      console.error("[dashboard] team-dashboard error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to compute team dashboard" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/recent-checkins
 * Workspace-wide recent KR check-ins (top 10, last 30 days). Powers the
 * `RecentCheckinsCard` on the Momentum dashboard. Auth + workspace-membership.
 */
router.get(
  "/:workspaceId/dashboard/recent-checkins",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const rows = await getWorkspaceRecentCheckins(req.workspaceId!, 10, 30);
      return res.json({ success: true, data: rows });
    } catch (err) {
      console.error("[dashboard] recent-checkins error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load recent check-ins" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/upcoming
 * Returns the workspace-wide "Coming up this week" feed for UpcomingCard
 * on /dashboard/momentum. Merges three sources (initiative milestones, KR
 * check-in cadence, plan reviews) for the next 7 calendar days, scoped to
 * the current user's plan visibility. See `server/lib/upcoming/` for the
 * compute pipeline. Spec: docs/superpowers/specs/2026-05-13-upcoming-card-design.md
 */
router.get(
  "/:workspaceId/dashboard/upcoming",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const items = await getWorkspaceUpcoming(
        req.workspaceId!,
        req.user!.id,
        req.workspaceRole as string,
      );
      return res.json({
        success: true,
        data: { items, count: items.length },
      });
    } catch (err) {
      console.error("[dashboard] upcoming error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load upcoming items" });
    }
  }
);

const LEADERBOARD_MODES: ReadonlyArray<InitiativeLeaderboardMode> = [
  "momentum",
  "progress",
  "at_risk",
];

/**
 * GET /api/workspaces/:workspaceId/dashboard/initiative-leaderboard?mode=...
 * Top 10 initiatives ranked per mode (momentum / progress / at_risk).
 * See `getInitiativeLeaderboard` for the per-mode filter + ranking rules.
 */
router.get(
  "/:workspaceId/dashboard/initiative-leaderboard",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const rawMode = (req.query.mode ?? "momentum") as string;
      if (!LEADERBOARD_MODES.includes(rawMode as InitiativeLeaderboardMode)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid leaderboard mode" });
      }
      const rows = await getInitiativeLeaderboard(
        req.workspaceId!,
        rawMode as InitiativeLeaderboardMode,
        10
      );
      return res.json({ success: true, data: rows });
    } catch (err) {
      console.error("[dashboard] initiative-leaderboard error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to load initiative leaderboard" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/for-you
 * User-scoped personal attention streams for the team-dashboard right rail.
 * Auth + workspace-membership only — rail is user-scoped across all teams.
 */
router.get(
  "/:workspaceId/dashboard/for-you",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      const [forYouData, anyIntegration, planCreatedAt, recentlyConnected] =
        await Promise.all([
          computeForYou(
            req.workspaceId!,
            req.user.id,
            { workspaceRole: req.workspaceRole as any },
          ),
          hasAnyIntegrationConnected(req.workspaceId!),
          getNewestPlanCreatedAt(req.workspaceId!),
          getRecentlyConnectedIntegration(req.workspaceId!, 60),
        ]);
      return res.json({
        success: true,
        data: {
          ...forYouData,
          meta: {
            ...forYouData.meta,
            planCreatedAt: planCreatedAt ? planCreatedAt.toISOString() : null,
            hasAnyIntegration: anyIntegration,
            recentlyConnectedIntegration: recentlyConnected
              ? {
                  type: recentlyConnected.type,
                  connectedAt: recentlyConnected.connectedAt.toISOString(),
                }
              : null,
          },
        },
      });
    } catch (err) {
      console.error("[dashboard] for-you error", err);
      return res
        .status(500)
        .json({ success: false, error: "Failed to compute for-you data" });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/activation
 * Live-derived 3-step activation state for the strategic dashboard hero.
 */
router.get(
  "/:workspaceId/dashboard/activation",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const [checkinCount, hasIntegration, memberCount] = await Promise.all([
        countWorkspaceCheckins(workspaceId),
        hasAnyIntegration(workspaceId),
        countWorkspaceMembers(workspaceId),
      ]);
      const data = computeActivationSteps({ checkinCount, hasIntegration, memberCount });
      return res.json({ success: true, data });
    } catch (err) {
      console.error("[dashboard] activation error", err);
      return res.status(500).json({ success: false, error: "Failed to compute activation state" });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/pace-insights?limit=5&offset=0
 * Workspace-level Pace insights feed for the strategic dashboard AND the
 * full-page `/pace/insights` route. Supports offset-based pagination with
 * a `hasMore` boundary marker (Phase C-2a Task 3).
 *
 * Backward compat: when `offset` is omitted, response shape stays
 * `{ items, count, hasMore }` where `count` is the oversampled total
 * (capped at 30) — the FAB dot's "X new" label keeps reading the same
 * field semantic it always has.
 */
router.get(
  "/:workspaceId/dashboard/pace-insights",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const parsed = limitQuerySchema.safeParse(req.query);
      const limit = Math.min(parsed.success ? parsed.data.limit ?? 5 : 5, 20);
      const offsetRaw = parseInt(String(req.query.offset ?? "0"), 10);
      const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
      const workspaceId = req.workspaceId!;

      if (offset === 0) {
        // Default / dashboard path: oversample to compute a higher-fidelity
        // count for the FAB dot label, then slice to the requested limit.
        const rows = await listWorkspacePaceInsightsFeed(
          workspaceId,
          Math.min(limit * 3, 30),
        );
        const items = rows.slice(0, limit);
        const hasMore = rows.length > limit;
        return res.json({
          success: true,
          data: { items, count: rows.length, hasMore },
        });
      }

      // Paginated path: fetch limit+1 to cheaply detect hasMore.
      const rows = await listWorkspacePaceInsightsFeed(workspaceId, limit + 1, offset);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);
      return res.json({
        success: true,
        data: { items, count: items.length, hasMore },
      });
    } catch (err) {
      console.error("[dashboard] pace-insights error", err);
      return res.status(500).json({ success: false, error: "Failed to fetch pace insights" });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/pulse-insights/by-entity?entityType=&entityId=
 * Returns the latest active (non-dismissed) Pace insight scoped to a specific
 * entity (e.g. initiative, key result), or null if none exists.
 *
 * Used by the InitiativeDetail v2 PaceSays block (Phase C-2b Task 7) to
 * render an entity-scoped insight inline on the page.
 */
router.get(
  "/:workspaceId/pulse-insights/by-entity",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const entityType = req.query.entityType ? String(req.query.entityType) : "";
      const entityId = req.query.entityId ? String(req.query.entityId) : "";
      if (!entityType || !entityId) {
        return res
          .status(400)
          .json({ success: false, error: "entityType and entityId required" });
      }
      const insight = await getLatestActivePaceInsightForEntity({
        workspaceId: req.workspaceId!,
        entityType,
        entityId,
      });
      return res.json({ success: true, data: insight });
    } catch (err) {
      console.error("[pulse-insights] by-entity error", err);
      return res.status(500).json({ success: false, error: "Failed to load insight" });
    }
  },
);

/**
 * POST /api/workspaces/:workspaceId/pulse-insights/:insightId/dismiss
 * Workspace-level dismiss (one member's dismiss hides for all).
 */
router.post(
  "/:workspaceId/pulse-insights/:insightId/dismiss",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const insightId = req.params.insightId as string;
      const ok = await dismissPaceInsight(workspaceId, insightId);
      if (!ok) return res.status(404).json({ success: false, error: "Insight not found" });
      try {
        await createAuditLog({
          workspaceId,
          userId: req.user!.id,
          action: "dismiss_pace_insight",
          entityType: "pulse_insight",
          entityId: insightId,
        });
      } catch (e) {
        console.error("[audit] dismiss_pace_insight audit failed", e);
      }
      return res.json({ success: true });
    } catch (err) {
      console.error("[pace-insights] dismiss error", err);
      return res.status(500).json({ success: false, error: "Failed to dismiss" });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/dashboard/unmapped-commits?limit=5
 * Recent github_commit strategy events that don't match any active repo->initiative mapping.
 */
router.get(
  "/:workspaceId/dashboard/unmapped-commits",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const parsed = limitQuerySchema.safeParse(req.query);
      const limit = parsed.success ? parsed.data.limit ?? 5 : 5;
      const workspaceId = req.workspaceId!;
      const result = await listUnmappedCommits(workspaceId, limit);
      return res.json({
        success: true,
        data: {
          items: result.items,
          count: result.items.length,
          hasInstallation: result.hasInstallation,
          totalRecentCommits: result.totalRecentCommits,
        },
      });
    } catch (err) {
      console.error("[dashboard] unmapped-commits error", err);
      return res.status(500).json({ success: false, error: "Failed to fetch unmapped commits" });
    }
  },
);

/**
 * GET /api/workspaces/:workspaceId/key-results
 * List workspace key results with optional ?status=at_risk and ?overdue=true filters.
 * Returns { success, data: { items, count } }
 */
router.get(
  "/:workspaceId/key-results",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const { status, overdue } = req.query;
      const parsed = limitQuerySchema.safeParse(req.query);
      const limit = parsed.success ? parsed.data.limit : undefined;

      let krs = await getWorkspaceKeyResultsForDashboard(workspaceId);

      if (status === "at_risk") {
        krs = krs.filter((k) => k.status === "at_risk" || k.status === "behind");
      } else if (status === "on_track") {
        // Positive signal — used by the dashboard AttentionStrip `on_track_krs`
        // slot. `achieved` belongs here too (a KR that hit target is by
        // definition on-track for the period).
        krs = krs.filter((k) => k.status === "on_track" || k.status === "achieved");
      }

      if (overdue === "true") {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        krs = krs.filter(
          (k) => !k.lastCheckinAt || new Date(k.lastCheckinAt) < sevenDaysAgo
        );
      }

      res.json({ success: true, data: paginateAndCount(krs, limit) });
    } catch (error) {
      console.error("Get workspace key results error:", error);
      res.status(500).json({ success: false, error: "Failed to get key results" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/velocity
 * Get velocity history for trend chart (last 12 weeks)
 */
router.get(
  "/:workspaceId/velocity",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const history = await getVelocityHistory(req.workspaceId!);
      res.json({ success: true, data: { snapshots: history } });
    } catch (error) {
      console.error("Get velocity history error:", error);
      res.status(500).json({ success: false, error: "Failed to get velocity history" });
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/feedback
 * Submit beta feedback
 */
router.post(
  "/:workspaceId/feedback",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const { feedbackText, rating, allowFollowup } = req.body;

      if (!feedbackText || typeof feedbackText !== "string" || !feedbackText.trim()) {
        return res.status(400).json({ success: false, error: "Feedback text is required" });
      }

      const feedback = await createBetaFeedback({
        workspaceId: req.workspaceId!,
        userId: req.user!.id,
        feedbackText: feedbackText.trim(),
        rating: typeof rating === "number" ? rating : undefined,
        allowFollowup: allowFollowup ?? false,
      });

      res.json({ success: true, feedback });
    } catch (error) {
      console.error("Submit feedback error:", error);
      res.status(500).json({ success: false, error: "Failed to submit feedback" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/me/teams
 * Returns the current user's actual team memberships in this workspace.
 * Editors use this to scope the assignable-teams dropdown to their own teams only;
 * /tasks reads the team role and primary flag for its default team and the cycles invitation.
 */
router.get(
  "/:workspaceId/me/teams",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const userTeamRows = await getUserTeams(req.user!.id, req.workspaceId!);
      const teams = userTeamRows.map((row) => ({
        id: row.team.id,
        name: row.team.name,
        color: row.team.color,
        isDefault: row.team.isDefault,
        role: row.teamRole.role,
        isPrimaryTeam: row.teamRole.isPrimaryTeam,
      }));
      res.json({ success: true, data: { teams } });
    } catch (error) {
      console.error("Get my teams error:", error);
      res.status(500).json({ success: false, error: "Failed to fetch your teams" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/me/welcome
 * The welcome card for someone who joined this workspace in the last 14 days:
 * their teams and the Key Results they own here. `{ show: false }` otherwise.
 */
router.get(
  "/:workspaceId/me/welcome",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      res.json({ success: true, data: await getJoinerWelcome(req.workspaceId!, req.user!.id) });
    } catch (error) {
      console.error("Get joiner welcome error:", error);
      res.status(500).json({ success: false, error: "Failed to load the welcome" });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/search-index
 *
 * Lightweight payload (titles only) for the ⌘K command palette's entity
 * search. Capped at 500 initiatives / 200 plans / 100 teams. The cap+1
 * row trick lets us detect truncation without a separate COUNT query.
 *
 * Cache-Control: private, max-age=60 — palette opens are infrequent and
 * entity titles change rarely.
 */
router.get(
  "/:workspaceId/search-index",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const wsId = req.workspaceId!;
      const INITIATIVE_CAP = 500;
      const PLAN_CAP = 200;
      const TEAM_CAP = 100;

      // Fetch one extra row above each cap so we can detect truncation cheaply.
      const [initiativesRaw, plansRaw, teamsRaw] = await Promise.all([
        db
          .select({ id: initiatives.id, title: initiatives.title })
          .from(initiatives)
          .where(eq(initiatives.workspaceId, wsId))
          .orderBy(desc(initiatives.updatedAt))
          .limit(INITIATIVE_CAP + 1),
        db
          .select({ id: plans.id, name: plans.name })
          .from(plans)
          .where(eq(plans.workspaceId, wsId))
          .orderBy(desc(plans.updatedAt))
          .limit(PLAN_CAP + 1),
        db
          .select({ id: teams.id, name: teams.name, color: teams.color })
          .from(teams)
          .where(eq(teams.workspaceId, wsId))
          .orderBy(asc(teams.name))
          .limit(TEAM_CAP + 1),
      ]);

      const truncated = {
        initiatives: initiativesRaw.length > INITIATIVE_CAP,
        plans: plansRaw.length > PLAN_CAP,
        teams: teamsRaw.length > TEAM_CAP,
      };

      res.setHeader("Cache-Control", "private, max-age=60");
      res.json({
        success: true,
        data: {
          initiatives: initiativesRaw.slice(0, INITIATIVE_CAP),
          plans: plansRaw.slice(0, PLAN_CAP),
          teams: teamsRaw.slice(0, TEAM_CAP),
          truncated,
        },
      });
    } catch (error) {
      // Log message + workspace ID for production triage. Promise.all collapses
      // 3 parallel queries into one rejection, so the message itself is the
      // best signal for which entity table failed.
      console.error(
        `[search-index] workspace=${req.workspaceId} error=`,
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ success: false, error: "Failed to fetch search index" });
    }
  }
);

// ============================================================================
// Team momentum endpoint
// ============================================================================

/**
 * GET /api/workspaces/:workspaceId/teams/:teamId/momentum
 *
 * Returns per-member momentum scores for the TeammatesRail on /dashboard/team.
 * Query params:
 *   period  - must be "7d" (only supported window; 400 otherwise).
 *   limit   - integer 1-24, default 8 (400 if out of range).
 *
 * Auth: requireAuth + requireWorkspace (workspace membership).
 * Access: computeTeamMomentum internally calls assertCanReadTeam.
 *   TeamAccessError("FORBIDDEN")              - 403
 *   TeamAccessError("NOT_FOUND_IN_WORKSPACE") - 404
 *   any other error                           - 500
 */
router.get(
  "/:workspaceId/teams/:teamId/momentum",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    const teamId = req.params.teamId as string;
    const workspaceId = req.workspaceId!;

    const period = String(req.query.period ?? "7d");
    if (period !== "7d") {
      return res
        .status(400)
        .json({ success: false, error: "Only period=7d is supported." });
    }

    const limitNum = Number(req.query.limit ?? 8);
    if (!Number.isFinite(limitNum) || limitNum < 1 || limitNum > 24) {
      return res
        .status(400)
        .json({ success: false, error: "limit must be 1-24." });
    }

    try {
      const result = await computeTeamMomentum(
        workspaceId,
        teamId,
        req.user!.id,
        (req.workspaceRole ?? "viewer") as WorkspaceRole,
        { limit: limitNum },
      );
      return res.json({ success: true, data: result });
    } catch (err) {
      if (err instanceof TeamAccessError) {
        if (err.code === "FORBIDDEN") {
          return res.status(403).json({
            success: false,
            error: "You don't have access to this team.",
          });
        }
        if (err.code === "NOT_FOUND_IN_WORKSPACE") {
          return res.status(404).json({
            success: false,
            error: "Team not found in this workspace.",
          });
        }
      }
      console.error("[/teams/:teamId/momentum] unexpected error:", err);
      return res
        .status(500)
        .json({ success: false, error: "Internal server error." });
    }
  },
);

export default router;
