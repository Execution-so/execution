import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "../../db";
import { agentActions, type AgentAction } from "@shared/schema";
import { getKeyResultInWorkspace } from "../../storage-scoped";
import { PROPOSED_ACTION_EXPIRY_MS } from "../agents/constants";
import { notifyActionProposed } from "../notifications/action-proposed";

/**
 * An agent member's Key Result check-in, as a proposal a person approves
 * (decision 0015, R3). The same `auto_checkin` row Pace proposes, so the
 * approval rule (edit rights on the Key Result's team) and the checkin
 * executor apply unchanged. Null when the Key Result is not in this workspace.
 *
 * One pending proposal per agent and Key Result (Sohaib, 2026-12-03): a new
 * value replaces the pending one and sends no second notice, so a looping
 * agent cannot flood approvers. Replaced, never edited: the old row expires
 * with its value intact, so an approval of the card a person saw fails as
 * already handled instead of recording a value they never saw.
 */
export async function proposeAgentCheckin(
  workspaceId: string,
  agentUserId: string,
  input: { keyResultId: string; currentValue: number; note?: string },
): Promise<{ agentActionId: string } | null> {
  if (!(await getKeyResultInWorkspace(input.keyResultId, workspaceId))) return null;
  const actionPayload = { keyResultId: input.keyResultId, currentValue: input.currentValue, note: input.note ?? "Proposed by an agent member" };
  const expiresAt = new Date(Date.now() + PROPOSED_ACTION_EXPIRY_MS);

  const { row, created } = await db.transaction(async (tx): Promise<{ row: AgentAction; created: boolean }> => {
    // Two calls for the same agent and Key Result take turns, so they cannot both insert.
    // Two-key form: its own namespace, so it never waits on another feature's hashtext lock.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('agent-checkin'), hashtext(${`${agentUserId}:${input.keyResultId}`}))`);
    // `status = proposed` in the WHERE: a row a person approved a moment ago is left alone.
    const replaced = await tx
      .update(agentActions)
      .set({ status: "expired", errorMessage: "Replaced by a newer proposal from the same agent" })
      .where(
        and(
          eq(agentActions.workspaceId, workspaceId),
          eq(agentActions.initiatedByUserId, agentUserId),
          eq(agentActions.actionType, "auto_checkin"),
          eq(agentActions.linkedKeyResultId, input.keyResultId),
          eq(agentActions.status, "proposed"),
          gt(agentActions.expiresAt, new Date()),
        ),
      )
      .returning({ id: agentActions.id });
    const [inserted] = await tx
      .insert(agentActions)
      .values({
        workspaceId,
        initiatedByUserId: agentUserId,
        actionType: "auto_checkin",
        status: "proposed",
        // CheckinPayload in the paid checkin executor.
        actionPayload,
        linkedKeyResultId: input.keyResultId,
        linkedInitiativeId: null,
        proposedAt: new Date(),
        expiresAt,
      })
      .returning();
    return { row: inserted, created: replaced.length === 0 };
  });

  // After the commit: the notice reads the row and may send mail, which no transaction waits on.
  if (created) await notifyActionProposed(row).catch((err) => console.error("[agent-members] proposal notice failed:", err));
  return { agentActionId: row.id };
}
