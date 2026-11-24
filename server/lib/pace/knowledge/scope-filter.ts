// Single SQL `where` clause builder for workspaceIntegrationKnowledge reads.
//
// D8/R-S1 decision: every Pace read of this table must funnel through this
// helper so the cross-tenant + cross-user zero-leakage guarantee stays
// coherent across all read paths (T5 recall_integration_knowledge tool,
// T11 admin tile, T13 zero-leakage test). Drift between sites is the
// most common cause of multi-tenant leaks, so we keep exactly one
// implementation.

import { and, eq, or } from "drizzle-orm";
import { workspaceIntegrationKnowledge } from "@shared/schema";

/**
 * Visibility filter for workspaceIntegrationKnowledge.
 *
 * Returns rows where:
 *   - workspaceId matches AND
 *   - isArchived = false AND (
 *       scopeKind='workspace' (always visible to workspace members)
 *       OR (scopeKind='user' AND scopeUserId = currentUserId) (own user-private rows)
 *     )
 *
 * Per spec §5.1 + D8 zero-leakage test (T13).
 *
 * Callers:
 *   - server/lib/pace/tools/recall-integration-knowledge.ts (T5)
 *   - server/lib/pace/knowledge/load-skill-data-provider.ts (T8)
 *   - server/routes/system-admin.ts integration-knowledge tile (T11)
 *   - server/lib/pace/knowledge/zero-leakage.test.ts (T13)
 */
export function paceKnowledgeScopeFilter(params: {
  workspaceId: string;
  currentUserId: string;
}) {
  return and(
    eq(workspaceIntegrationKnowledge.workspaceId, params.workspaceId),
    eq(workspaceIntegrationKnowledge.isArchived, false),
    or(
      eq(workspaceIntegrationKnowledge.scopeKind, "workspace"),
      and(
        eq(workspaceIntegrationKnowledge.scopeKind, "user"),
        eq(workspaceIntegrationKnowledge.scopeUserId, params.currentUserId)
      )
    )
  );
}
