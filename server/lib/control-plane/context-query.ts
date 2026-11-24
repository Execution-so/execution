import { buildStrategyGraphContext } from "../strategy-graph/graph-context-builder";
import { buildDocumentContext } from "../documents/document-context-builder";
import { getWorkspaceDecisions } from "../../storage";
import { checkTokenBudget, consumeTokens } from "../billing/token-tracker";
import { getTierConfig } from "../billing/tier-config";
import { getWorkspaceTier } from "../billing/tier-guard";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { getModelClient, isAiConfigured } from "../ai/provider";

export interface ContextResult {
  strategyPatterns: string;
  recentActivity: string;
  documentInsights: string;
  decisions: Array<{
    id: string;
    title: string;
    status: string;
    impact: string | null;
    decidedAt: string | null;
  }>;
  relevanceSummary?: string;
}

export async function queryContext(
  workspaceId: string,
  query?: string,
  currentUserId: string | null = null,
): Promise<ContextResult> {
  // The API, the MCP server and the Slack bot answer from here. The event log
  // is free; patterns, documents and decisions are read only for a tier that
  // includes them, so a workspace that moved down a tier is not served them.
  const tierHas = getTierConfig(await getWorkspaceTier(workspaceId)).features;

  // Build strategy graph context (patterns + recent events)
  const events = await buildStrategyGraphContext(workspaceId);
  const graphCtx = tierHas.strategyGraph ? events : { ...events, patternSummary: "No computed patterns yet." };

  // Build document context.
  // D14: when the caller has no app user identity (Slack bot, anon
  // control-plane query), passing `null` restricts the document context to
  // workspace-visible docs only — private docs stay hidden.
  const docCtx = tierHas.documents
    ? await buildDocumentContext(workspaceId, currentUserId, [])
    : { companyInsights: "", teamInsights: "" };

  // Fetch active decisions
  const decisions = tierHas.strategyRooms ? await getWorkspaceDecisions(workspaceId, { limit: 20 }) : [];

  const formattedDecisions = decisions.map((d) => ({
    id: d.id,
    title: d.title,
    status: d.status,
    impact: d.impact,
    decidedAt: d.decidedAt ? new Date(d.decidedAt).toISOString() : null,
  }));

  const result: ContextResult = {
    strategyPatterns: graphCtx.patternSummary,
    recentActivity: graphCtx.recentActivity,
    documentInsights: docCtx.companyInsights || docCtx.teamInsights || "No document insights available.",
    decisions: formattedDecisions,
  };

  // If a query is provided, use Haiku to rank/filter results
  if (query && (await isAiConfigured(workspaceId)) && (await checkTokenBudget(workspaceId)).allowed) {
    const contextBlob = `PATTERNS:\n${graphCtx.patternSummary}\n\nRECENT ACTIVITY:\n${graphCtx.recentActivity}\n\nDOCUMENTS:\n${docCtx.companyInsights}\n\nDECISIONS:\n${formattedDecisions.map((d) => `- ${d.title} (${d.status})`).join("\n")}`;

    try {
      const { client: anthropic, modelId } = await getModelClient("interface", { workspaceId });
      const response = await anthropic.messages.create({
        model: modelId,
        max_tokens: 512,
        messages: [
          {
            role: "user",
            content: `Given this strategic context, answer the query concisely.\n\nCONTEXT:\n${contextBlob}\n\nQUERY: ${query}`,
          },
        ],
      });

      const text = response.content[0]?.type === "text" ? response.content[0].text : "";
      result.relevanceSummary = text;

      await consumeTokens({
        workspaceId,
        userId: PACE_SYSTEM_USER_ID, // user_id is a foreign key; a made-up id failed the insert and nothing was charged
        model: "interface",
        modelId,
        requestType: "control_plane_context",
        promptTokens: response.usage?.input_tokens ?? 0,
        completionTokens: response.usage?.output_tokens ?? 0,
      }).catch((err) => console.error("[ControlPlane] Token tracking error:", err));
    } catch (err) {
      console.error("[ControlPlane] Context query AI error:", err);
    }
  }

  return result;
}
