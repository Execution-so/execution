import {
  getWorkspacePlans,
  getPlanObjectives,
  getObjectiveKeyResults,
  getWorkspaceKrPredictions,
} from "../../storage";
import { elapsedRatio } from "../dates/elapsed-ratio";
import type { Plan, KeyResult, KrPrediction } from "@shared/schema";

interface PriorityItem {
  keyResultId: string;
  keyResultTitle: string;
  objectiveTitle: string;
  planName: string;
  teamId: string | null;
  status: string;
  progressPercentage: number;
  priorityScore: number;
  achievementProbability: number | null;
  owner: string | null;
  targetDate: string | null;
}

export interface PrioritiesResult {
  priorities: PriorityItem[];
  totalActiveKRs: number;
  atRiskCount: number;
  behindCount: number;
}

export async function getStrategicPriorities(
  workspaceId: string,
  opts?: { teamId?: string }
): Promise<PrioritiesResult> {
  // Fetch active plans
  const allPlans = await getWorkspacePlans(workspaceId, opts);
  const activePlans = allPlans.filter((p) =>
    ["active", "on_track", "at_risk"].includes(p.status)
  );

  // Fetch predictions for achievement probability lookup
  const predictions = await getWorkspaceKrPredictions(workspaceId);
  const predictionMap = new Map<string, KrPrediction>();
  for (const pred of predictions) {
    const existing = predictionMap.get(pred.keyResultId);
    if (!existing || new Date(pred.predictedAt) > new Date(existing.predictedAt)) {
      predictionMap.set(pred.keyResultId, pred);
    }
  }

  const items: PriorityItem[] = [];

  for (const plan of activePlans) {
    const objectives = await getPlanObjectives(plan.id);
    for (const obj of objectives) {
      const krs = await getObjectiveKeyResults(obj.id);
      for (const kr of krs) {
        if (kr.status === "achieved") continue;

        const prediction = predictionMap.get(kr.id);
        const achievementProb = prediction?.achievementProbability ?? null;

        const priorityScore = computePriorityScore(kr, plan, achievementProb);

        items.push({
          keyResultId: kr.id,
          keyResultTitle: kr.title,
          objectiveTitle: obj.title,
          planName: plan.name,
          teamId: plan.teamId,
          status: kr.status,
          progressPercentage: Number(kr.progressPercentage ?? 0),
          priorityScore,
          achievementProbability: achievementProb,
          owner: kr.ownerId,
          targetDate: plan.timePeriodEnd,
        });
      }
    }
  }

  // Sort by priority score descending (highest urgency first)
  items.sort((a, b) => b.priorityScore - a.priorityScore);

  return {
    priorities: items.slice(0, 50),
    totalActiveKRs: items.length,
    atRiskCount: items.filter((i) => i.status === "at_risk").length,
    behindCount: items.filter((i) => i.status === "behind").length,
  };
}

function computePriorityScore(
  kr: KeyResult,
  plan: Plan,
  achievementProbability: number | null
): number {
  // Status urgency (40%)
  const statusScores: Record<string, number> = {
    behind: 100,
    at_risk: 75,
    not_started: 50,
    on_track: 25,
  };
  const statusScore = statusScores[kr.status] ?? 25;

  // Time pressure (30%) — how close to deadline
  let timePressure = 50;
  if (plan.timePeriodStart && plan.timePeriodEnd) {
    const start = new Date(plan.timePeriodStart);
    const end = new Date(plan.timePeriodEnd);
    if (end.getTime() > start.getTime()) {
      const elapsed = elapsedRatio(start, end, new Date());
      timePressure = elapsed * 100;
    }
  }

  // Inverse achievement probability (30%)
  const inverseProb = achievementProbability !== null
    ? 100 - achievementProbability
    : 50; // default mid-range if no prediction

  return Math.round(
    statusScore * 0.4 + timePressure * 0.3 + inverseProb * 0.3
  );
}
