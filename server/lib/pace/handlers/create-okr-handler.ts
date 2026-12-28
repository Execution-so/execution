import { initiativeDates } from "./initiative-dates";
import { db } from "../../../db";
import { plans, objectives, keyResults, initiatives, initiativeKrLinks } from "@shared/schema";
import { getDefaultTeam, getPulseMessages } from "../../../storage";
import { userStatedNumbers } from "../../onboarding/baseline-lock";
import { paceKrParents } from "../../../edition-pace";
import { logStrategyEvent } from "../../strategy-graph/event-logger";
import { resolveDefaultTeamId, TeamAccessError, type WorkspaceRole } from "../../teams/team-access";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";
import type { ToolContext } from "../tools/types";

export interface PerformCreateOkrInput {
  objective: { title: string; description?: string };
  keyResults: Array<{
    title: string;
    description?: string;
    target: number;
    /** Kept only when the user wrote this number in the conversation; otherwise saved as no baseline yet. */
    baseline?: number;
    unit: string;
  }>;
  initiatives?: Array<{
    title: string;
    description?: string;
    linkedKrTitle?: string;
    startDate?: string;
    endDate?: string;
  }>;
}

export interface PerformCreateOkrOutput {
  planId: string;
  objectiveId: string;
  keyResultIds: string[];
  initiativeIds: string[];
  summary: string;
}

/**
 * Creates a Plan + Objective + Key Results + (optionally) Initiatives as a single
 * atomic DB transaction. Any failure mid-sequence rolls back the whole thing.
 *
 * Called from TWO paths during the tool-use migration:
 *  1. The legacy CREATE_OKR switch-case branch in pulse.ts (until Phase 1 Task 17).
 *  2. The new create_okr tool handler.
 *
 * This eliminates the dual-path duplication window flagged in eng review C1.
 *
 * Schema note: initiatives table has NO keyResultId column — the canonical
 * KR link is via the initiativeKrLinks join table (verified 2026-05-08 against
 * shared/schema.ts). Each initiative insert is followed by an initiativeKrLinks
 * insert inside the same transaction.
 */
export async function performCreateOkr(
  input: PerformCreateOkrInput,
  ctx: ToolContext,
): Promise<PerformCreateOkrOutput> {
  // POST /plans is requireEditor; the chat routes take any member.
  if (!hasWorkspaceRole(ctx.userRole, "editor")) throw new Error(VIEW_ONLY_REFUSAL);
  const now = new Date();
  if (!input.objective.title.trim() || !input.keyResults.length || input.keyResults.some(kr => !kr.title.trim())) {
    throw new Error("Give the objective and at least one Key Result a title.");
  }
  // Resolve every link against this draft before saving anything. Guessing
  // the first KR would give the user a valid plan with the wrong links.
  const titles = input.keyResults.map(kr => kr.title.trim());
  const draft = (input.initiatives ?? []).map(item => {
    if (!item.title.trim()) throw new Error("Give each initiative a title.");
    const target = item.linkedKrTitle?.trim() ?? (titles.length === 1 ? titles[0] : undefined);
    const index = titles.indexOf(target ?? "");
    if (!target || index < 0 || titles.lastIndexOf(target) !== index) {
      throw new Error("Match each initiative to one unique Key Result title from this draft.");
    }
    return { title: item.title, description: item.description, index, ...initiativeDates(item, now) };
  });
  const quarterStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
  const quarterEnd = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 + 3, 0);

  const companyTeam = await getDefaultTeam(ctx.workspaceId);

  const linkable = paceKrParents ? await paceKrParents.linkable(ctx.workspaceId, input.keyResults) : new Set<string>();

  // Resolve initiative team BEFORE opening the transaction so we fail fast on
  // TeamAccessError rather than rolling back half-done work.
  let defaultTeamIdForInitiatives: string | null = null;
  if (input.initiatives && input.initiatives.length > 0) {
    try {
      defaultTeamIdForInitiatives = await resolveDefaultTeamId(ctx.userId, ctx.workspaceId, ctx.userRole as WorkspaceRole);
    } catch (err) {
      if (err instanceof TeamAccessError && err.code === "TEAM_REQUIRED") {
        throw new Error(
          "Cannot create initiatives: the user belongs to multiple teams and no target team was specified.",
        );
      }
      throw err;
    }
  }

  // A baseline is kept only when the user wrote that number in this
  // conversation; the model's own number is dropped. Read before the
  // transaction opens (pool IRON RULE). Tool outputs of earlier turns are not
  // saved, so a number Pace read there is dropped too.
  const userText = (await getPulseMessages(ctx.conversationId, { limit: 100 }))
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .join("\n");
  const stated = new Set(userStatedNumbers(userText));
  const keptBaseline = (b?: number) => (b != null && stated.has(b) ? String(b) : null);
  const dropped = input.keyResults.filter((kr) => kr.baseline != null && keptBaseline(kr.baseline) === null);

  // Patch #12: REAL transaction — inline tx.insert calls so a mid-sequence
  // failure rolls back ALL writes atomically. Storage helpers use the global
  // `db` and would defeat the transaction.
  const result = await db.transaction(async (tx) => {
    const [plan] = await tx.insert(plans).values({
      workspaceId: ctx.workspaceId,
      name: input.objective.title,
      description: input.objective.description || "",
      ownerId: ctx.userId,
      teamId: companyTeam?.id,
      timePeriodStart: quarterStart.toISOString().split("T")[0],
      timePeriodEnd: quarterEnd.toISOString().split("T")[0],
      status: "active",
    }).returning();

    const [objective] = await tx.insert(objectives).values({
      planId: plan.id,
      title: input.objective.title,
      description: input.objective.description || "",
      ownerId: ctx.userId,
      orderIndex: 0,
    }).returning();

    const keyResultIds: string[] = [];
    for (let i = 0; i < input.keyResults.length; i++) {
      const krData = input.keyResults[i];
      const [kr] = await tx.insert(keyResults).values({
        objectiveId: objective.id,
        title: krData.title,
        description: krData.description || "",
        ownerId: ctx.userId,
        target: String(krData.target),
        baseline: keptBaseline(krData.baseline),
        currentValue: keptBaseline(krData.baseline),
        unit: krData.unit,
        orderIndex: i,
      }).returning();
      keyResultIds.push(kr.id);

      if (paceKrParents) await paceKrParents.link(tx, kr.id, krData, linkable);
    }

    const initiativeIds: string[] = [];
    if (defaultTeamIdForInitiatives) {
      for (const initItem of draft) {
        const linkedKrId = keyResultIds[initItem.index];
        const { startDate, endDate } = initItem;

        // Schema note: initiatives table has NO keyResultId column.
        // The canonical KR link is via initiativeKrLinks join table.
        const [initiative] = await tx.insert(initiatives).values({
          workspaceId: ctx.workspaceId,
          title: initItem.title,
          description: initItem.description || "",
          ownerId: ctx.userId,
          teamId: defaultTeamIdForInitiatives,
          startDate,
          endDate,
          status: "not_started",
        }).returning();
        initiativeIds.push(initiative.id);

        // Insert the KR link into initiativeKrLinks join table (canonical 1:1 link).
        await tx.insert(initiativeKrLinks).values({
          initiativeId: initiative.id,
          keyResultId: linkedKrId,
        }).returning();
      }
    }

    const summary = [
      `Created plan "${plan.name}" with ${keyResultIds.length} KR(s) and ${initiativeIds.length} initiative(s).`,
      ...dropped.map((kr) => `"${kr.title}" has no baseline yet: that number is not one the user wrote here.`),
    ].join(" ");

    return {
      planId: plan.id,
      objectiveId: objective.id,
      keyResultIds,
      initiativeIds,
      summary,
      // Returned for post-commit logStrategyEvent emission below.
      _planForLog: plan,
      _objectiveForLog: objective,
    };
  });

  // Post-commit side effects: emit strategy events ONLY after the tx commits.
  // If the tx rolls back, no phantom audit entries. logStrategyEvent is
  // fire-and-forget and writes to its own table (strategy_events), so it's
  // safe to call outside the transaction.
  try {
    logStrategyEvent({
      workspaceId: result._planForLog.workspaceId,
      eventType: "plan_created",
      entityType: "plan",
      entityId: result.planId,
      userId: result._planForLog.ownerId,
      teamId: result._planForLog.teamId ?? undefined,
      source: "pace_tool",
      payload: { name: result._planForLog.name, status: result._planForLog.status },
    });
    logStrategyEvent({
      workspaceId: result._planForLog.workspaceId,
      eventType: "okr_created",
      entityType: "objective",
      entityId: result.objectiveId,
      userId: result._objectiveForLog.ownerId ?? result._planForLog.ownerId,
      teamId: result._planForLog.teamId ?? undefined,
      source: "pace_tool",
      payload: { title: result._objectiveForLog.title, planId: result.planId },
    });
    for (const krId of result.keyResultIds) {
      logStrategyEvent({
        workspaceId: result._planForLog.workspaceId,
        eventType: "okr_created",
        entityType: "key_result",
        entityId: krId,
        userId: result._planForLog.ownerId,
        teamId: result._planForLog.teamId ?? undefined,
        source: "pace_tool",
        payload: { objectiveId: result.objectiveId },
      });
    }
  } catch (e) {
    console.warn("[Pace/performCreateOkr] post-commit logStrategyEvent failed (non-fatal)", e);
  }

  // Strip the internal _* fields before returning to caller.
  const { _planForLog, _objectiveForLog, ...output } = result;
  return output;
}
