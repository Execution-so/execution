// Single write-site helper for workspace_integration_knowledge inserts.
//
// D6 decision: every Pace write to this table must funnel through here so
// the source/scope invariants below stay coherent across all three future
// call sites (T5 note_integration_knowledge tool, T10 R7 refresh-explore
// orchestrator, future chat-driven user_taught handler).
//
// Pattern: select-then-insert-or-update (matches drift-finding-narrative/
// storage.ts convention). We do NOT use onConflictDoUpdate({ target: [...] })
// because the unique constraint here is enforced by TWO partial indexes
// (one with WHERE scope_kind = 'workspace', one with WHERE scope_kind =
// 'user' — see shared/schema.ts lines 3006-3011). Postgres ON CONFLICT
// requires the conflict-target predicate to match the partial-index
// predicate exactly, and drizzle 0.45.x doesn't expose a `targetWhere`
// hook. The select-then-update path sidesteps the issue.

import { and, eq, isNull } from "drizzle-orm";
import { db } from "../../../db";
import {
  workspaceIntegrationKnowledge,
  type InsertWorkspaceIntegrationKnowledge,
} from "@shared/schema";

export interface InsertIntegrationKnowledgeInput {
  workspaceId: string;
  integrationType: string;
  scopeKind: "workspace" | "user";
  scopeUserId?: string | null;
  knowledgeKey: string;
  knowledgeValue: string;
  source: "oauth_probe" | "pace_learned" | "user_taught";
  /** numeric(3,2) — pass as string per Drizzle decimal convention. */
  confidence: string;
  writtenByUserId: string | null;
}

/**
 * Single write site for all workspaceIntegrationKnowledge inserts. Enforces
 * source/scope invariants from spec §5.1 D6:
 *   - oauth_probe: scope must be 'workspace' (probes are workspace-level)
 *   - pace_learned: scope must be 'workspace' in v1 (Pace writes workspace-only)
 *   - user_taught: scope may be 'workspace' or 'user'
 *
 *   - scope='user' requires scopeUserId NOT NULL
 *   - scope='workspace' requires scopeUserId IS NULL
 *
 * On conflict against the active (isArchived=false) partial unique index for
 * the row's scope_kind, the existing row is updated in place (knowledgeValue,
 * confidence, writtenAt, isArchived=false). This un-archives a previously
 * archived row if a re-write lands on the same key.
 *
 * Reused by:
 *   - server/lib/pace/tools/note-integration-knowledge.ts (pace_learned, user_taught)
 *   - server/lib/integrations/refresh-explore/orchestrator.ts (oauth_probe)
 *   - chat-driven user_taught handler (future)
 */
export async function insertIntegrationKnowledge(
  input: InsertIntegrationKnowledgeInput
): Promise<void> {
  // === Scope-shape invariants ===
  if (input.scopeKind === "user" && !input.scopeUserId) {
    throw new Error(
      "insertIntegrationKnowledge: scopeUserId is required when scopeKind='user'"
    );
  }
  if (input.scopeKind === "workspace" && input.scopeUserId) {
    throw new Error(
      "insertIntegrationKnowledge: scopeUserId must be NULL when scopeKind='workspace'"
    );
  }

  // === Source-scope invariants (D6) ===
  if (input.source === "oauth_probe" && input.scopeKind !== "workspace") {
    throw new Error(
      "insertIntegrationKnowledge: oauth_probe rows must have scopeKind='workspace'"
    );
  }
  if (input.source === "pace_learned" && input.scopeKind !== "workspace") {
    throw new Error(
      "insertIntegrationKnowledge: pace_learned rows must have scopeKind='workspace' in v1"
    );
  }
  // user_taught: any scope OK

  const row: InsertWorkspaceIntegrationKnowledge = {
    workspaceId: input.workspaceId,
    integrationType: input.integrationType,
    scopeKind: input.scopeKind,
    scopeUserId: input.scopeUserId ?? null,
    knowledgeKey: input.knowledgeKey,
    knowledgeValue: input.knowledgeValue,
    source: input.source,
    confidence: input.confidence,
    writtenByUserId: input.writtenByUserId,
  };

  // Look up the active row (if any) on the partial-unique key for this scope.
  // Workspace scope: (workspaceId, integrationType, knowledgeKey) WHERE scope='workspace' AND scopeUserId IS NULL
  // User scope:      (workspaceId, integrationType, scopeUserId, knowledgeKey) WHERE scope='user'
  const existing = await db
    .select({ id: workspaceIntegrationKnowledge.id })
    .from(workspaceIntegrationKnowledge)
    .where(
      and(
        eq(workspaceIntegrationKnowledge.workspaceId, input.workspaceId),
        eq(workspaceIntegrationKnowledge.integrationType, input.integrationType),
        eq(workspaceIntegrationKnowledge.scopeKind, input.scopeKind),
        input.scopeKind === "user"
          ? eq(workspaceIntegrationKnowledge.scopeUserId, input.scopeUserId as string)
          : isNull(workspaceIntegrationKnowledge.scopeUserId),
        eq(workspaceIntegrationKnowledge.knowledgeKey, input.knowledgeKey),
        eq(workspaceIntegrationKnowledge.isArchived, false)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(workspaceIntegrationKnowledge)
      .set({
        knowledgeValue: row.knowledgeValue,
        confidence: row.confidence,
        source: row.source,
        writtenByUserId: row.writtenByUserId,
        writtenAt: new Date(),
        isArchived: false, // defensive — re-write un-archives
      })
      .where(eq(workspaceIntegrationKnowledge.id, existing[0].id));
    return;
  }

  await db.insert(workspaceIntegrationKnowledge).values(row);
}
