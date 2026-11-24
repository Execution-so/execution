import { and, eq, or } from "drizzle-orm";
import { documents } from "@shared/schema";

/**
 * Single SQL `where` clause for filtering document reads by visibility.
 *
 * Returns rows where:
 *   - workspaceId matches AND (
 *       visibility = 'workspace' (visible to all workspace members)
 *       OR (visibility = 'private' AND uploadedByUserId = currentUserId)
 *     )
 *
 * If `currentUserId` is null (e.g. Slack bot or anonymous control-plane
 * caller has no app user identity), only workspace-visible docs
 * are returned — private docs are not exposed to unauthenticated callers.
 *
 * D14: applied at ALL document read paths to prevent private-doc leakage.
 * Spec §5.8 + C5 codex finding (multi-path leak) + IRON RULE regression
 * (existing workspace-shared docs default to 'workspace' on migration and
 * MUST remain visible to all workspace members).
 *
 * Callers that already JOIN documents in a larger query should call this
 * helper inside their `and(...)` clause; the filter only references
 * `documents.*` columns so it composes cleanly with any join.
 */
export function documentVisibilityFilter(params: {
  workspaceId: string;
  currentUserId: string | null;
}) {
  if (params.currentUserId === null) {
    return and(
      eq(documents.workspaceId, params.workspaceId),
      eq(documents.visibility, "workspace"),
    );
  }
  return and(
    eq(documents.workspaceId, params.workspaceId),
    or(
      eq(documents.visibility, "workspace"),
      and(
        eq(documents.visibility, "private"),
        eq(documents.uploadedByUserId, params.currentUserId),
      ),
    ),
  );
}
