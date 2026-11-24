import { eq } from "drizzle-orm";
import { db } from "../../../db";
import { keyResults, krCheckins, objectives, plans } from "@shared/schema";
import { logStrategyEvent } from "../../strategy-graph/event-logger";
import { markPlanNarrativeStaleForEntities, markKrNarrativeStaleForEntities } from "../../../edition-pace";
import { getKeyResultInWorkspace } from "../../../storage-scoped";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";
import type { ToolContext } from "../tools/types";

export type KrStatus =
  | "not_started"
  | "on_track"
  | "at_risk"
  | "behind"
  | "achieved";

export interface PerformUpdateOkrStatusInput {
  keyResultId: string;
  status: KrStatus;
  /** Optional comment — saved as a krCheckin annotation. Does NOT change currentValue. */
  comment?: string;
}

export interface PerformUpdateOkrStatusOutput {
  keyResultId: string;
  newStatus: KrStatus;
  summary: string;
}

/**
 * Status-only update of a Key Result. Use auto_checkin for value/progress changes
 * (those require human-in-the-loop approval per the existing UX).
 *
 * Migrated from the UPDATE_OKR_STATUS branch in pulse.ts (lines ~1282-1336
 * pre-migration). The legacy path called getKeyResult + updateKeyResult +
 * (optionally) createKRCheckin in series with no atomicity. The tool-loop path
 * wraps the KR update + checkin insert in a single db.transaction so a failed
 * checkin no longer leaves a mismatched status without an audit trail.
 *
 * The same rules as PATCH /plans/:planId/key-results/:keyResultId: an editor
 * or above (requireEditor), and the Key Result must belong to the caller's
 * workspace. Another workspace's Key Result reads the same as a missing one.
 */
export async function performUpdateOkrStatus(
  input: PerformUpdateOkrStatusInput,
  ctx: ToolContext,
): Promise<PerformUpdateOkrStatusOutput> {
  if (!hasWorkspaceRole(ctx.userRole, "editor")) throw new Error(VIEW_ONLY_REFUSAL);
  const existing = await getKeyResultInWorkspace(input.keyResultId, ctx.workspaceId);
  if (!existing) {
    throw new Error(
      `I couldn't find the key result you're referring to. Double-check the ID or tell me which KR by name.`,
    );
  }

  const objRows = await db
    .select()
    .from(objectives)
    .where(eq(objectives.id, existing.objectiveId))
    .limit(1);
  const objective = objRows[0];
  const planRows = objective
    ? await db.select().from(plans).where(eq(plans.id, objective.planId)).limit(1)
    : [];
  const plan = planRows[0];

  await db.transaction(async (tx) => {
    await tx
      .update(keyResults)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(keyResults.id, input.keyResultId))
      .returning();

    if (input.comment) {
      // newValue is NOT NULL in schema; coerce a null currentValue to "0".
      // Status-only updates don't change the value — previousValue mirrors
      // newValue here so the audit trail reads "still at X".
      const carriedValue = existing.currentValue ?? "0";
      await tx
        .insert(krCheckins)
        .values({
          keyResultId: input.keyResultId,
          userId: ctx.userId,
          previousValue: existing.currentValue,
          newValue: carriedValue,
          status: input.status,
          comment: input.comment,
        })
        .returning();
    }
  });

  // Post-commit staleness fan-out, mirrors the PATCH key-result REST route
  // (server/routes/plans.ts). Best-effort: the helpers are already warn-only
  // internally, but this handler wraps them too so a future change to either
  // helper's contract can never turn a staleness miss into a failed status
  // update.
  const workspaceId = plan?.workspaceId ?? ctx.workspaceId;
  try {
    await markPlanNarrativeStaleForEntities("kr", input.keyResultId, workspaceId);
    await markKrNarrativeStaleForEntities("kr", input.keyResultId, workspaceId);
  } catch (e) {
    console.warn(
      "[Pace/performUpdateOkrStatus] post-commit staleness mark failed (non-fatal)",
      e,
    );
  }

  // Post-commit audit. Non-fatal — matches create_okr / create_initiative pattern.
  try {
    logStrategyEvent({
      workspaceId: plan?.workspaceId ?? ctx.workspaceId,
      eventType: "okr_modified",
      entityType: "key_result",
      entityId: input.keyResultId,
      userId: existing.ownerId,
      teamId: plan?.teamId ?? undefined,
      source: "pace_tool",
      payload: {
        title: existing.title,
        oldStatus: existing.status,
        newStatus: input.status,
        commentAdded: Boolean(input.comment),
      },
    });
  } catch (e) {
    console.warn(
      "[Pace/performUpdateOkrStatus] post-commit logStrategyEvent failed (non-fatal)",
      e,
    );
  }

  return {
    keyResultId: input.keyResultId,
    newStatus: input.status,
    summary: `Marked "${existing.title}" as ${input.status.replace(/_/g, " ")}.`,
  };
}
