import { db } from "../../db";
import { agentActionTypeEnum, notificationPreferences, notifications, users, workspaceMembers, workspaces, type AgentAction } from "@shared/schema";
import { BRAND } from "@shared/brand";
import { and, eq, inArray, ne, or } from "drizzle-orm";
import { sendEmail } from "../email";
import { renderActionProposedEmail } from "../email-templates";
import { isNightlyCard } from "../agents/nightly-card";
import { workspaceHasFeature } from "../billing/tier-guard";
import { isWorkspaceIdLocked } from "../billing/trial-manager";

const APP_URL = process.env.APP_URL || BRAND.url;
const TYPE = "agent_action_proposed" as const;

/** The Activity page's names for each action (client/src/lib/agent-action-labels.ts). Typed on the enum. */
const LABELS: Record<(typeof agentActionTypeEnum.enumValues)[number], string> = {
  jira_create_issues: "Jira issues",
  linear_create_issues: "Linear issues",
  clickup_create_tasks: "ClickUp tasks",
  slack_send_message: "a Slack message",
  slack_send_dm: "a Slack DM",
  auto_checkin: "an automatic check-in",
  composio_execute: "an app action",
  pace_call: "a conversation",
};

/**
 * Tells the workspace's owners and admins (they can approve any action) that
 * Pace proposed one, in the app and by email, each as their preference for
 * agent_action_proposed says (on when none is saved). When an agent member
 * proposed it, the notice names the agent and its sponsor is told too, whatever
 * their role (decision 0015). Not the person who asked
 * Pace: they see the card in the chat. Not a nightly card: owners get those as
 * Momentum's morning cards. Not a workspace without agent actions (Free, and
 * every self-hosted one): it has no Activity page to send anyone to. Returns
 * how many people were told in the app.
 */
export async function notifyActionProposed(action: AgentAction): Promise<number> {
  if (action.status !== "proposed" || action.actionType === "pace_call" || isNightlyCard(action.actionPayload)) return 0;
  if (!(await workspaceHasFeature(action.workspaceId, "agentActions"))) return 0;
  // A locked workspace cannot approve, so nobody is mailed about a proposal (D2).
  if (await isWorkspaceIdLocked(action.workspaceId)) return 0;

  const [initiator] = await db
    .select({ kind: users.kind, name: users.fullName, sponsorId: workspaceMembers.invitedByUserId })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(eq(workspaceMembers.workspaceId, action.workspaceId), eq(workspaceMembers.userId, action.initiatedByUserId)))
    .limit(1);
  const agent = initiator?.kind === "agent" ? initiator : null;
  const proposer = agent?.name || "Pace";
  const approvers = inArray(workspaceMembers.role, ["owner", "admin"]);

  const recipients = await db
    .select({ id: users.id, fullName: users.fullName, email: users.email })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, action.workspaceId),
        agent?.sponsorId ? or(approvers, eq(workspaceMembers.userId, agent.sponsorId)) : approvers,
        ne(workspaceMembers.userId, action.initiatedByUserId),
        eq(users.status, "active"),
        // An agent sponsoring an agent is not a person to tell.
        eq(users.kind, "person"),
      ),
    );
  if (recipients.length === 0) return 0;

  const saved = new Map(
    (
      await db
        .select({
          userId: notificationPreferences.userId,
          inApp: notificationPreferences.inAppEnabled,
          email: notificationPreferences.emailEnabled,
        })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.notificationType, TYPE),
            inArray(notificationPreferences.userId, recipients.map((r) => r.id)),
          ),
        )
    ).map((p) => [p.userId, p]),
  );

  const label = LABELS[action.actionType] ?? "an action";
  const inApp = recipients.filter((r) => saved.get(r.id)?.inApp ?? true);
  if (inApp.length > 0) {
    await db.insert(notifications).values(
      inApp.map((r) => ({
        userId: r.id,
        workspaceId: action.workspaceId,
        type: TYPE,
        title: `${proposer} proposed ${label}`,
        message: "Waiting for approval. Nothing runs until someone approves it.",
        relatedEntityType: "agent_action",
        relatedEntityId: action.id,
      })),
    );
  }

  const toEmail = recipients.filter((r) => saved.get(r.id)?.email ?? true);
  if (toEmail.length > 0) {
    // The proposal does not wait on the mail.
    void (async () => {
      const [workspace] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, action.workspaceId));
      for (const r of toEmail) {
        const html = renderActionProposedEmail({
          recipientName: r.fullName || "there",
          proposerName: proposer,
          actionLabel: label,
          workspaceName: workspace?.name ?? BRAND.name,
          activityUrl: `${APP_URL}/pace/activity`,
        });
        await sendEmail(r.email, `${proposer} proposed ${label}`, html);
      }
    })().catch((err) => console.error("[notify] action proposed email failed:", err));
  }
  return inApp.length;
}
