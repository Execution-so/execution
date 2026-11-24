import { db } from "../../db";
import { notifications, users, workspaces, initiatives } from "@shared/schema";
import { BRAND } from "@shared/brand";
import { eq, inArray } from "drizzle-orm";
import { sendEmail } from "../email";
import { renderInitiativeAssignedEmail } from "../email-templates";

const APP_URL = process.env.APP_URL || BRAND.url;

export async function notifyInitiativeAssigned(params: {
  initiativeId: string;
  addedUserIds: string[];
  assignerName: string;
}): Promise<void> {
  const { initiativeId, addedUserIds, assignerName } = params;
  if (addedUserIds.length === 0) return;

  const [initiative] = await db
    .select({
      id: initiatives.id,
      title: initiatives.title,
      workspaceId: initiatives.workspaceId,
    })
    .from(initiatives)
    .where(eq(initiatives.id, initiativeId));
  if (!initiative) return;

  const [workspace] = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, initiative.workspaceId));
  if (!workspace) return;

  const recipients = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
    })
    .from(users)
    .where(inArray(users.id, addedUserIds));

  if (recipients.length === 0) return;

  const inAppRows = recipients.map((u) => ({
    userId: u.id,
    workspaceId: initiative.workspaceId,
    type: "initiative_assigned" as const,
    title: `You were assigned to "${initiative.title}"`,
    message: `${assignerName} added you as an assignee.`,
    relatedEntityType: "initiative",
    relatedEntityId: initiative.id,
  }));
  await db.insert(notifications).values(inAppRows);

  const initiativeUrl = `${APP_URL}/initiatives/${initiative.id}`;
  await Promise.all(
    recipients.map(async (u) => {
      const html = await renderInitiativeAssignedEmail({
        recipientName: u.fullName || "there",
        initiativeTitle: initiative.title,
        workspaceName: workspace.name,
        assignerName,
        initiativeUrl,
      });
      await sendEmail(
        u.email,
        `You've been assigned to "${initiative.title}"`,
        html
      );
    })
  );
}
