import type { ToolContext, ReadToolResult } from "../tools/types";
import {
  getPlan,
  getTeam,
  getPlanObjectives,
  getObjectiveKeyResults,
  getInitiativeCountsByPlan,
} from "../../../storage";
import { assertWorkspaceOwned } from "./workspace-ownership";
import { liveKrStatus } from "../../kr/live-status";

export interface GetPlanDetailsInput {
  planId: string;
}

export interface PlanDetailsData {
  id: string;
  name: string;
  description: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  teamId: string | null;
  teamName: string | null;
  parentPlanId: string | null;
  objectives: Array<{
    id: string;
    title: string;
    description: string | null;
    keyResults: Array<{
      id: string;
      title: string;
      status: string;
      currentValue: number | null;
      // null is "no baseline yet": the first check-in sets it. Never report it as 0.
      baseline: number | null;
      target: number;
      unit: string;
    }>;
  }>;
  initiativeCount: number;
}

export type GetPlanDetailsOutput = ReadToolResult<PlanDetailsData>;

/**
 * Fetch full plan detail including objectives + KRs + initiatives count.
 *
 * Zero-leakage rule (via assertWorkspaceOwned): cross-workspace plans return
 * `not_found` indistinguishably from missing plans.
 *
 * Why this tool exists: on 2026-05-03 Pace fabricated objectives + KRs for an
 * empty draft plan because it only had the workspace-snapshot ACTIVE PLANS list
 * (names only). Pace can now read ground truth here before describing a plan.
 */
export async function getPlanDetails(
  input: GetPlanDetailsInput,
  ctx: ToolContext,
): Promise<GetPlanDetailsOutput> {
  const plan = await getPlan(input.planId);
  const guard = assertWorkspaceOwned(plan, input.planId, ctx, "Plan");
  if (guard) return guard;

  // D5 codex finding #3: getInitiativeCountsByPlan takes ONLY workspaceId and
  // returns ALL plans' counts. We filter for this plan after the call.
  const [team, objectives, initiativeCounts] = await Promise.all([
    plan!.teamId ? getTeam(plan!.teamId) : Promise.resolve(null),
    getPlanObjectives(plan!.id),
    getInitiativeCountsByPlan(ctx.workspaceId),
  ]);

  const objectivesWithKRs = await Promise.all(
    objectives.map(async (obj) => {
      const krs = await getObjectiveKeyResults(obj.id);
      return {
        id: obj.id,
        title: obj.title,
        description: obj.description ?? null,
        keyResults: krs.map((kr) => ({
          id: kr.id,
          title: kr.title,
          status: liveKrStatus(kr, plan!.timePeriodStart, plan!.timePeriodEnd),
          currentValue: kr.currentValue == null ? null : Number(kr.currentValue),
          baseline: kr.baseline == null ? null : Number(kr.baseline),
          target: Number(kr.target ?? 0),
          unit: kr.unit ?? "",
        })),
      };
    }),
  );

  const countRow = initiativeCounts.find((r) => r.planId === plan!.id);

  return {
    status: "ok",
    data: {
      id: plan!.id,
      name: plan!.name,
      description: plan!.description ?? null,
      status: plan!.status,
      // Drizzle plan rows expose `timePeriodStart`/`timePeriodEnd` (legacy
      // schema naming). We surface the friendlier names to Pace.
      startDate: plan!.timePeriodStart ?? null,
      endDate: plan!.timePeriodEnd ?? null,
      teamId: plan!.teamId ?? null,
      teamName: team?.name ?? null,
      parentPlanId: plan!.parentPlanId ?? null,
      objectives: objectivesWithKRs,
      initiativeCount: countRow?.count ?? 0,
    },
  };
}
