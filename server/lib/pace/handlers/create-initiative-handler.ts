import { db } from "../../../db";
import { initiatives, initiativeKrLinks } from "@shared/schema";
import { logStrategyEvent } from "../../strategy-graph/event-logger";
import { getKeyResultInWorkspace } from "../../../storage-scoped";
import {
  canAssignToTeam,
  resolveDefaultTeamId,
  TeamAccessError,
  type WorkspaceRole,
} from "../../teams/team-access";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";
import type { ToolContext } from "../tools/types";

export interface PerformCreateInitiativeInput {
  title: string;
  description?: string;
  /**
   * UUID of the Key Result this initiative serves. REQUIRED — every initiative
   * must link to exactly one KR (per shared/schema.ts initiativeKrLinks unique
   * constraint + CLAUDE.md invariant 13). Pace pulls KR IDs from the INTERNAL
   * KR ID MAP in the system prompt's context block.
   *
   * Note: legacy regex parser fell back to "first KR in workspace" when this
   * was missing. The tool requires it explicitly; if Pace doesn't know the
   * right KR it should ask the user instead of silently linking to whatever
   * comes first.
   */
  keyResultId: string;
  /**
   * Team UUID. Optional. If omitted, falls back to the user's primary team.
   * If the user belongs to multiple teams with no default, throws so Pace
   * asks which team this initiative belongs under.
   */
  teamId?: string;
  status?: "not_started" | "in_progress" | "blocked" | "completed" | "cancelled";
  startDate?: string;
  endDate?: string;
}

export interface PerformCreateInitiativeOutput {
  initiativeId: string;
  linkedKeyResultId: string;
  teamId: string;
  summary: string;
}

/**
 * Creates an initiative + its KR link as a single atomic transaction.
 *
 * Migration of the legacy CREATE_INITIATIVE branch in pulse.ts (lines
 * 1269-1346 pre-migration). The legacy path called the `createInitiative`
 * storage helper (no tx) followed by `linkInitiativeToKR` (also no tx),
 * leaving room for an orphaned initiative if the link insert failed.
 * The tool-loop path closes that gap by wrapping both inserts in a single
 * `db.transaction` — a mid-sequence failure rolls back the initiative too.
 *
 * Schema note: initiatives table has NO keyResultId column. The canonical
 * link lives in initiativeKrLinks (unique on initiativeId + keyResultId).
 *
 * The same rules as POST /initiatives: an editor or above (requireEditor),
 * and the Key Result must belong to the caller's workspace. Another
 * workspace's Key Result reads the same as a missing one.
 */
export async function performCreateInitiative(
  input: PerformCreateInitiativeInput,
  ctx: ToolContext,
): Promise<PerformCreateInitiativeOutput> {
  if (!hasWorkspaceRole(ctx.userRole, "editor")) throw new Error(VIEW_ONLY_REFUSAL);
  if (!(await getKeyResultInWorkspace(input.keyResultId, ctx.workspaceId))) {
    throw new Error(
      `I couldn't find the key result you're referring to. Double-check the ID or tell me which KR by name.`,
    );
  }

  // Resolve team BEFORE opening the transaction so TeamAccessError fails
  // fast (matches the create_okr handler pattern).
  const role = ctx.userRole as WorkspaceRole;
  let resolvedTeamId: string;
  try {
    if (input.teamId) {
      const allowed = await canAssignToTeam(ctx.userId, ctx.workspaceId, role, input.teamId);
      if (!allowed) {
        throw new Error(
          `Cannot assign initiative to team ${input.teamId} — either it doesn't exist or you don't have permission.`,
        );
      }
      resolvedTeamId = input.teamId;
    } else {
      resolvedTeamId = await resolveDefaultTeamId(ctx.userId, ctx.workspaceId, role);
    }
  } catch (err) {
    if (err instanceof TeamAccessError && err.code === "TEAM_REQUIRED") {
      throw new Error(
        "I can't create this initiative because you're a member of multiple teams. Please tell me which team this should go under.",
      );
    }
    throw err;
  }

  const startDate = input.startDate || new Date().toISOString().split("T")[0];
  const endDate =
    input.endDate || new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const status = input.status || "not_started";

  const result = await db.transaction(async (tx) => {
    const [initiative] = await tx
      .insert(initiatives)
      .values({
        workspaceId: ctx.workspaceId,
        teamId: resolvedTeamId,
        title: input.title,
        description: input.description || "",
        ownerId: ctx.userId,
        status,
        startDate,
        endDate,
      })
      .returning();

    await tx
      .insert(initiativeKrLinks)
      .values({
        initiativeId: initiative.id,
        keyResultId: input.keyResultId,
      })
      .returning();

    return {
      initiativeId: initiative.id,
      linkedKeyResultId: input.keyResultId,
      teamId: resolvedTeamId,
      summary: `Created initiative "${initiative.title}".`,
      _initiativeForLog: initiative,
    };
  });

  // Post-commit audit: emit strategy event ONLY after the tx commits, so a
  // rolled-back tx never leaves a phantom event. Non-fatal — matches
  // create_okr handler pattern.
  try {
    logStrategyEvent({
      workspaceId: result._initiativeForLog.workspaceId,
      eventType: "initiative_created",
      entityType: "initiative",
      entityId: result.initiativeId,
      userId: result._initiativeForLog.ownerId,
      teamId: result._initiativeForLog.teamId ?? undefined,
      source: "pace_tool",
      payload: {
        title: result._initiativeForLog.title,
        keyResultId: result.linkedKeyResultId,
      },
    });
  } catch (e) {
    console.warn("[Pace/performCreateInitiative] post-commit logStrategyEvent failed (non-fatal)", e);
  }

  const { _initiativeForLog, ...output } = result;
  return output;
}
