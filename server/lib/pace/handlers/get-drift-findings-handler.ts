import type { ToolContext, ReadToolResult } from "../tools/types";
import { listDriftFindings } from "../../../storage";

export interface GetDriftFindingsInput {
  entityType?: "initiative" | "objective" | "key_result";
  entityId?: string;
  severity?: "high" | "medium" | "low";
  limit?: number;
}

export interface DriftFindingRow {
  id: string;
  entityType: string;
  entityId: string;
  keyResultId: string | null;
  severity: "high" | "medium" | "low";
  score: number;
  claim: string;
  detectedAt: string;
  status: string; // 'new' | 'acknowledged' | 'snoozed' | 'resolved' | 'accepted'
}

export type GetDriftFindingsOutput = ReadToolResult<DriftFindingRow[]>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/**
 * Phase 4 — get_drift_findings.
 *
 * Reads drift radar findings filtered by severity / entityType / entityId.
 * The storage helper does the heavy lifting (DB filtering + post-fetch dedup
 * by initiative + status-based exclusion of resolved/accepted/active-snoozed).
 * This handler only normalizes the row shape into the read-tool envelope.
 *
 * `entityType` supports "initiative", "objective", and "key_result".
 * drift_findings has a keyResultId column (added for customer-signal rows); "key_result"
 * now routes to that column. "plan" filter is still not supported (no plan_id column).
 *
 * Schema reality: `claim` is a top-level NOT NULL column on drift_findings
 * (see shared/schema.ts). Prefer it; fall back to `signalBreakdown.claim`
 * for legacy rows, then synthesize from `signalType` only as a last resort.
 * Acknowledgement is tracked via the `status` enum (new/acknowledged/snoozed/
 * resolved/accepted) — there is no `acknowledgedAt` timestamp column.
 *
 * Note: `signalBreakdown` is jsonb (Drizzle types it as `unknown`). A single
 * localized `as any` cast is acceptable here per Task 7b plan — don't propagate.
 */
export async function getDriftFindings(
  input: GetDriftFindingsInput,
  ctx: ToolContext,
): Promise<GetDriftFindingsOutput> {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  const opts: Parameters<typeof listDriftFindings>[1] = { limit };
  if (input.severity) opts.severity = input.severity;
  if (input.entityType) opts.entityType = input.entityType;
  if (input.entityId) opts.entityId = input.entityId;

  const rows = await listDriftFindings(ctx.workspaceId, opts);

  const data: DriftFindingRow[] = rows.map((r) => ({
    id: r.id,
    // CS rows: keyResultId is the anchor (initiativeId null); if a future row carries both, keyResultId takes display precedence.
    entityType: r.keyResultId ? "key_result" : r.initiativeId ? "initiative" : r.objectiveId ? "objective" : "workspace",
    entityId: r.keyResultId || r.initiativeId || r.objectiveId || "",
    keyResultId: r.keyResultId ?? null,
    severity: r.severity,
    score: Number(r.driftScore ?? 0),
    claim: r.claim ?? (r.signalBreakdown as any)?.claim ?? `${r.signalType ?? "drift"} signal`,
    detectedAt: typeof r.createdAt === "string" ? r.createdAt : r.createdAt.toISOString(),
    status: r.status ?? "new",
  }));

  const result: GetDriftFindingsOutput = { status: "ok", data };
  if (data.length >= limit) {
    result.truncation = {
      returned: data.length,
      hint: `Returned ${data.length} findings (cap). Narrow by severity, entityType, or entityId to see fewer.`,
    };
  }
  return result;
}
