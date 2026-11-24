// Phase 1 Integration Intelligence (2026-05-28) — Pace's read-side tool for
// workspace_integration_knowledge. Funnels through paceKnowledgeScopeFilter
// (single read-site, cross-tenant + cross-user zero-leakage guarantee).
//
// Ordering: confidence × recency. Higher confidence + more recently touched
// rows surface first (via GREATEST(last_used_at, written_at) recency proxy).
//
// A7/P3: lastUsedAt updates are fire-and-forget so parallelSafe:true stays
// honest — awaiting the update would serialize concurrent calls.

import { z } from "zod";
import type { PaceTool, ToolContext } from "./types";
import { recallIntegrationKnowledgeRows, type RecalledRow } from "../knowledge/recall-knowledge";

const inputSchema = z.object({
  integrationType: z.string().min(1).max(50),
  keys: z.array(z.string()).optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});
type Input = z.infer<typeof inputSchema>;

type Output =
  | { status: "ok"; rows: RecalledRow[] }
  | { status: "error"; reason: string };

export const recallIntegrationKnowledgeTool: PaceTool<Input, Output> = {
  name: "recall_integration_knowledge",
  description:
    "Recall stored learnings about a specific integration. Returns rows ordered by " +
    "confidence × recency. Mostly called via load_skill but exposed for cross-integration recall.",
  inputSchema: {
    type: "object",
    properties: {
      integrationType: { type: "string" },
      keys: { type: "array", items: { type: "string" } },
      limit: { type: "number", minimum: 1, maximum: 50 },
    },
    required: ["integrationType"],
  },
  parallelSafe: true,

  async handler(rawInput: Input, ctx: ToolContext): Promise<Output> {
    const parsed = inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { status: "error", reason: parsed.error.message };
    }
    const input = parsed.data;

    const rows = await recallIntegrationKnowledgeRows({
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      integrationType: input.integrationType,
      limit: input.limit,
    });
    return { status: "ok", rows };
  },
};
