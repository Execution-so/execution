import {
  getWorkspacePlans,
  getPlanObjectives,
  getObjectiveKeyResults,
  getWorkspaceInitiatives,
} from "../../storage";
import { consumeTokens } from "../billing/token-tracker";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { getModelClient, isAiConfigured } from "../ai/provider";

interface RelatedKR {
  keyResultId: string;
  keyResultTitle: string;
  objectiveTitle: string;
  relevanceScore: number;
}

interface PotentialConflict {
  initiativeId: string;
  initiativeName: string;
  reason: string;
}

export interface AlignmentResult {
  alignmentScore: number;
  relatedKeyResults: RelatedKR[];
  potentialConflicts: PotentialConflict[];
  recommendation: string;
}

export async function checkAlignment(
  workspaceId: string,
  description: string,
  teamId?: string
): Promise<AlignmentResult> {
  if (!(await isAiConfigured(workspaceId))) {
    throw new Error("AI not configured");
  }

  // Fetch active OKRs
  const allPlans = await getWorkspacePlans(workspaceId, teamId ? { teamId } : undefined);
  const activePlans = allPlans.filter((p) =>
    ["active", "on_track", "at_risk"].includes(p.status)
  );

  const okrContext: string[] = [];
  for (const plan of activePlans) {
    const objectives = await getPlanObjectives(plan.id);
    for (const obj of objectives) {
      const krs = await getObjectiveKeyResults(obj.id);
      for (const kr of krs) {
        okrContext.push(
          `KR[${kr.id}]: "${kr.title}" (Obj: "${obj.title}", Plan: "${plan.name}", Status: ${kr.status})`
        );
      }
    }
  }

  // Fetch existing initiatives for overlap detection
  const initiatives = await getWorkspaceInitiatives(workspaceId, {});
  const activeInitiatives = initiatives
    .filter((i) => ["in_progress", "not_started"].includes(i.status))
    .slice(0, 30);

  const initiativeContext = activeInitiatives
    .map((i) => `Initiative[${i.id}]: "${i.title}" (Status: ${i.status})`)
    .join("\n");

  const prompt = `You are a strategic alignment analyzer. Given a proposed initiative description and the current OKRs and initiatives, score alignment and detect conflicts.

CURRENT OKRs:
${okrContext.join("\n") || "No active OKRs found."}

CURRENT INITIATIVES:
${initiativeContext || "No active initiatives."}

PROPOSED INITIATIVE:
"${description}"

Respond ONLY with valid JSON matching this schema:
{
  "alignmentScore": <0-100, how well this aligns with current strategy>,
  "relatedKeyResults": [{"keyResultId": "<id>", "keyResultTitle": "<title>", "objectiveTitle": "<obj title>", "relevanceScore": <0-100>}],
  "potentialConflicts": [{"initiativeId": "<id>", "initiativeName": "<name>", "reason": "<why it conflicts>"}],
  "recommendation": "<1-2 sentence recommendation>"
}`;

  const { client: anthropic, modelId } = await getModelClient("interface", { workspaceId });
  const response = await anthropic.messages.create({
    model: modelId,
    max_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content[0]?.type === "text" ? response.content[0].text : "";

  // Track token consumption
  await consumeTokens({
    workspaceId,
    userId: PACE_SYSTEM_USER_ID, // user_id is a foreign key; a made-up id failed the insert and nothing was charged
    model: "interface",
    modelId,
    requestType: "control_plane_alignment",
    promptTokens: response.usage?.input_tokens ?? 0,
    completionTokens: response.usage?.output_tokens ?? 0,
  }).catch((err) => console.error("[ControlPlane] Token tracking error:", err));

  // Parse JSON from response
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return {
      alignmentScore: 50,
      relatedKeyResults: [],
      potentialConflicts: [],
      recommendation: "Unable to parse alignment analysis. Please try again.",
    };
  }

  try {
    const parsed = JSON.parse(jsonMatch[0]) as AlignmentResult;
    return {
      alignmentScore: Math.max(0, Math.min(100, parsed.alignmentScore ?? 50)),
      relatedKeyResults: Array.isArray(parsed.relatedKeyResults) ? parsed.relatedKeyResults : [],
      potentialConflicts: Array.isArray(parsed.potentialConflicts) ? parsed.potentialConflicts : [],
      recommendation: parsed.recommendation ?? "",
    };
  } catch {
    return {
      alignmentScore: 50,
      relatedKeyResults: [],
      potentialConflicts: [],
      recommendation: "Unable to parse alignment analysis. Please try again.",
    };
  }
}
