import { db } from "../../db";
import { readGaps } from "@shared/schema";
import { and, eq, sql } from "drizzle-orm";
import type { InferInsertModel } from "drizzle-orm";

export type ReadGapDataType = "metric" | "document" | "activity";
export type ReadGapReason = "auth" | "scope" | "not_found" | "ambiguous" | "unsupported" | "execution_error" | "timeout" | "wrong_value";

export async function upsertReadGap(input: {
  workspaceId: string;
  conversationId?: string | null;
  dataType: ReadGapDataType;
  tool: string;
  targetKey: string;
  targetPhrase: string;
  reason: ReadGapReason;
  actionName?: string | null;
  resolverVersion?: string | null;
  contextJson?: unknown;
  demand?: boolean;
}): Promise<void> {
  const values: InferInsertModel<typeof readGaps> = {
    workspaceId: input.workspaceId,
    conversationId: input.conversationId ?? null,
    dataType: input.dataType,
    tool: input.tool,
    targetKey: input.targetKey,
    targetPhrase: input.targetPhrase,
    reason: input.reason,
    actionName: input.actionName ?? null,
    resolverVersion: input.resolverVersion ?? null,
    contextJson: (input.contextJson ?? null) as any,
    demand: input.demand ?? false,
  };
  await db.insert(readGaps).values(values).onConflictDoUpdate({
    target: [
      readGaps.workspaceId,
      readGaps.dataType,
      readGaps.tool,
      readGaps.targetKey,
      readGaps.reason,
      readGaps.resolverVersion,
    ],
    set: {
      occurrenceCount: sql`${readGaps.occurrenceCount} + 1`,
      lastSeenAt: sql`now()`,
      targetPhrase: input.targetPhrase,
      contextJson: values.contextJson,
      ...(input.demand ? { demand: true as const } : {}),
    },
  });
}

export async function setReadGapDemand(id: string, workspaceId: string): Promise<void> {
  await db
    .update(readGaps)
    .set({ demand: true })
    .where(and(eq(readGaps.id, id), eq(readGaps.workspaceId, workspaceId)));
}

export async function aggregateReadGaps() {
  return db
    .select({
      tool: readGaps.tool,
      targetKey: readGaps.targetKey,
      reason: readGaps.reason,
      occurrences: sql<number>`sum(${readGaps.occurrenceCount})::int`,
      demandCount: sql<number>`sum(case when ${readGaps.demand} then 1 else 0 end)::int`,
    })
    .from(readGaps)
    .groupBy(readGaps.tool, readGaps.targetKey, readGaps.reason);
}
