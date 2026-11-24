import { eq } from "drizzle-orm";
import { db } from "../../db";
import { plans, workspaces, pulseConversations } from "@shared/schema";

/**
 * Ends onboarding in one transaction: the draft plan goes live, the workspace
 * is marked set up, and its onboarding conversations become ordinary chats.
 * The caller has already checked that the plan belongs to the workspace.
 */
export async function commitOnboardingDraft(
  workspaceId: string,
  planId: string,
  planPatch: { name?: string; description?: string; measuresOnly?: boolean } = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(plans)
      .set({ ...planPatch, status: "active", updatedAt: new Date() })
      .where(eq(plans.id, planId));

    await tx
      .update(workspaces)
      .set({ onboardingCompleted: true, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));

    await tx
      .update(pulseConversations)
      .set({ phase: "chat", title: "Onboarding Chat", updatedAt: new Date() })
      .where(eq(pulseConversations.workspaceId, workspaceId));
  });
}
