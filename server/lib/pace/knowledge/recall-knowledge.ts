// Shared recall helper — used by the recall_integration_knowledge tool AND
// load_skill's composio-skill prepend. Centralizes the confidence × recency
// query so there is exactly one read-site for workspace_integration_knowledge.
//
// Ordering: confidence × recency proxy via GREATEST(last_used_at, written_at).
// Fire-and-forget lastUsedAt bump keeps callers parallel-safe.

import { db } from "../../../db";
import { workspaceIntegrationKnowledge } from "@shared/schema";
import { sql, and, eq, inArray, count } from "drizzle-orm";
import { paceKnowledgeScopeFilter } from "./scope-filter";

export interface RecalledRow {
  knowledgeKey: string;
  knowledgeValue: string;
  source: string;
  confidence: string;
  writtenAt: Date;
}

/**
 * Shared recall query (confidence × recency), workspace+user scoped. Used by
 * the recall_integration_knowledge tool AND load_skill's composio-skill prepend.
 * Fire-and-forget lastUsedAt bump keeps it parallel-safe.
 */
export async function recallIntegrationKnowledgeRows(args: {
  workspaceId: string;
  userId: string;
  integrationType: string;
  limit?: number;
}): Promise<RecalledRow[]> {
  const rows = await db
    .select({
      id: workspaceIntegrationKnowledge.id,
      knowledgeKey: workspaceIntegrationKnowledge.knowledgeKey,
      knowledgeValue: workspaceIntegrationKnowledge.knowledgeValue,
      source: workspaceIntegrationKnowledge.source,
      confidence: workspaceIntegrationKnowledge.confidence,
      writtenAt: workspaceIntegrationKnowledge.writtenAt,
    })
    .from(workspaceIntegrationKnowledge)
    .where(
      and(
        paceKnowledgeScopeFilter({
          workspaceId: args.workspaceId,
          currentUserId: args.userId,
        }),
        eq(workspaceIntegrationKnowledge.integrationType, args.integrationType)
      )
    )
    .orderBy(sql`
      confidence::numeric *
      (1.0 / (1.0 + EXTRACT(EPOCH FROM (now() - GREATEST(last_used_at, written_at))) / 86400.0))
      DESC
    `)
    .limit(args.limit ?? 20);

  // Fire-and-forget lastUsedAt update (keeps parallelSafe honest).
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    void db
      .update(workspaceIntegrationKnowledge)
      .set({ lastUsedAt: new Date() })
      .where(inArray(workspaceIntegrationKnowledge.id, ids))
      .catch((err: unknown) =>
        console.warn("[recall-knowledge] lastUsedAt update failed:", err)
      );
  }

  return rows.map(({ id: _id, ...r }) => r);
}

/** One-line formatting of recalled rows for the load_skill summary. */
export function formatRecalledKnowledge(rows: RecalledRow[]): string {
  return rows.map((r) => `${r.knowledgeKey}: ${r.knowledgeValue}`).join("; ");
}


/**
 * F1a (2026-09-13): the cross-integration variant for the WHAT PACE REMEMBERS
 * prompt block. Same scope filter and the same confidence x recency order,
 * no integrationType filter, no lastUsedAt bump (ambient injection is not a
 * use). One discrete pooled read.
 */
export async function recallKnowledgeAcrossIntegrations(args: {
  workspaceId: string;
  userId: string;
  limit?: number;
}): Promise<Array<RecalledRow & { integrationType: string }>> {
  return db
    .select({
      integrationType: workspaceIntegrationKnowledge.integrationType,
      knowledgeKey: workspaceIntegrationKnowledge.knowledgeKey,
      knowledgeValue: workspaceIntegrationKnowledge.knowledgeValue,
      source: workspaceIntegrationKnowledge.source,
      confidence: workspaceIntegrationKnowledge.confidence,
      writtenAt: workspaceIntegrationKnowledge.writtenAt,
    })
    .from(workspaceIntegrationKnowledge)
    .where(
      paceKnowledgeScopeFilter({ workspaceId: args.workspaceId, currentUserId: args.userId })
    )
    .orderBy(sql`
      confidence::numeric *
      (1.0 / (1.0 + EXTRACT(EPOCH FROM (now() - GREATEST(last_used_at, written_at))) / 86400.0))
      DESC
    `)
    .limit(args.limit ?? 5);
}

/**
 * F2 (2026-10-14): saved rows per integration under the same scope as the
 * reads, so the WHAT PACE REMEMBERS block can say how many it left out.
 */
export async function countKnowledgeByIntegration(args: {
  workspaceId: string;
  userId: string;
}): Promise<Record<string, number>> {
  const rows = await db
    .select({ integrationType: workspaceIntegrationKnowledge.integrationType, n: count() })
    .from(workspaceIntegrationKnowledge)
    .where(paceKnowledgeScopeFilter({ workspaceId: args.workspaceId, currentUserId: args.userId }))
    .groupBy(workspaceIntegrationKnowledge.integrationType);
  return Object.fromEntries(rows.map((r) => [r.integrationType, Number(r.n)]));
}
