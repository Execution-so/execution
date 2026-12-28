// "../../../db" bypasses the vitest db-stub alias (which only matches the
// literal "../db" / "./db" strings) and resolves to the real server/db.ts.
// See vitest.config.ts for the long-form explanation.
import { db } from "../../../db";
import { integrations } from "@shared/schema";
import { and, eq, sql } from "drizzle-orm";
import { lockedWorkspaceSql } from "../../billing/trial-manager";
import { insertIntegrationKnowledge } from "../../pace/knowledge/storage";
import { probeLinear } from "./probes/linear-probe";
import { probeJira } from "./probes/jira-probe";
import { probeClickUp } from "./probes/clickup-probe";
import { probeSlack } from "./probes/slack-probe";
import type { ProbeResult } from "./probes/types";
import { probeComposioApp } from "../../../edition-apps";

const PROBE_TIMEOUT_MS = 30_000;

interface RefreshState {
  lastBreakingChange?: { detectedAt: string; signature: string };
}

/**
 * R7 daily refresh-explore job.
 *
 * Per workspace × per active integration (from the `integrations` table):
 *   1) Call typed probe adapter (linear/jira/clickup/slack)
 *   2) Compare result to integrations.configuration
 *   3) Upsert new surfaces as oauth_probe rows immediately
 *   4) For breaking changes: REQUIRE 2 consecutive runs before emitting
 *      pace_learned (R-7-1 false-positive guard — transient API hiccup
 *      shouldn't emit a learning)
 *
 * GitHub R7 deferred — installations live in github_app_installations, not
 * the integrations table. The github-probe exists (T9) but isn't wired here
 * in v1. Adding it later means iterating that table alongside this one.
 *
 * NO LLM. ~5 integrations × ~3 HTTP calls = ~15 calls/day/workspace.
 *
 * IRON RULE (T6, repeated for T10): no probe call is wrapped in
 * db.transaction(). Each probe is a multi-second HTTP call; holding a
 * pooled connection across it would starve the pool under load. State
 * updates around each probe happen as discrete `db.update(...)` calls.
 */
export async function runRefreshExplore(opts: { workspaceId?: string } = {}): Promise<void> {
  const rows = await db
    .select()
    .from(integrations)
    .where(and(
      eq(integrations.status, "active"),
      opts.workspaceId ? eq(integrations.workspaceId, opts.workspaceId) : undefined,
      sql`exists (select 1 from workspaces w where w.id = ${integrations.workspaceId}
        and not ${sql.raw(lockedWorkspaceSql("w"))})`,
    ));

  for (const row of rows) {
    try {
      let probe: ProbeResult;
      if (row.substrate === "composio") {
        // Composio rows carry no native credentials: an account that is not
        // ACTIVE answers null and is skipped; an active one is surface-probed
        // through the catalog-gated read path, same envelope as a native row.
        const composioProbe = await probeComposioApp(row);
        if (!composioProbe) continue;
        probe = composioProbe;
      } else {
        probe = await dispatchProbeWithTimeout(row.integrationType, {
          workspaceId: row.workspaceId,
          credentials: row.credentials as any,
        });

        await db
          .update(integrations)
          .set({ lastRefreshAt: new Date() })
          .where(eq(integrations.id, row.id));
      }

      if (!probe.ok) {
        if (probe.authExpired) {
          await db
            .update(integrations)
            .set({ status: "disconnected" })
            .where(eq(integrations.id, row.id));
        }
        // retryable failures: skip — next daily pass will retry. We DO NOT
        // emit pace_learned on a transient failure (the 2-run guard is for
        // surface removals, not probe failures).
        continue;
      }

      const oldConfig = (row.configuration as any) ?? {};
      const newData = probe.data;
      const diff = diffConfiguration(oldConfig, newData);

      // === NEW surfaces → emit oauth_probe rows immediately ===
      // Per spec §5.3 / R-7-1: additions are unambiguous (a team/project/
      // channel exists in the upstream right now), so we DO NOT require
      // two consecutive runs.
      for (const newSurface of diff.added) {
        await insertIntegrationKnowledge({
          workspaceId: row.workspaceId,
          integrationType: row.integrationType,
          scopeKind: "workspace",
          knowledgeKey: newSurface.key,
          knowledgeValue: JSON.stringify(newSurface.value),
          source: "oauth_probe",
          confidence: "1.00",
          writtenByUserId: null,
        });
      }

      // === BREAKING changes → 2-consecutive-runs guard ===
      // A surface that disappeared from the probe could be a real removal
      // (project archived, team deleted) OR a transient API hiccup (probe
      // returned partial data). We only emit pace_learned after the same
      // signature persists across two consecutive runs.
      const refreshState = (row.refreshState as RefreshState) ?? {};
      const currentSignature = signatureOfBreaking(diff.removed);

      if (diff.removed.length > 0) {
        if (refreshState.lastBreakingChange?.signature === currentSignature) {
          // Second consecutive run with the same removed-set → real removal.
          for (const removed of diff.removed) {
            await insertIntegrationKnowledge({
              workspaceId: row.workspaceId,
              integrationType: row.integrationType,
              scopeKind: "workspace",
              knowledgeKey: `breaking_${removed.key}`,
              knowledgeValue: `${removed.key} was removed (detected ${new Date().toISOString()}). Update references.`,
              source: "pace_learned",
              confidence: "0.70",
              writtenByUserId: null,
            });
          }
          // Clear the guard so a third run doesn't re-emit.
          await db
            .update(integrations)
            .set({ refreshState: {} })
            .where(eq(integrations.id, row.id));
        } else {
          // First sighting (or signature changed) → arm the guard.
          await db
            .update(integrations)
            .set({
              refreshState: {
                lastBreakingChange: {
                  detectedAt: new Date().toISOString(),
                  signature: currentSignature,
                },
              },
            })
            .where(eq(integrations.id, row.id));
        }
      } else if (refreshState.lastBreakingChange) {
        // Previous run armed the guard but this run sees no removals → reset.
        await db
          .update(integrations)
          .set({ refreshState: {} })
          .where(eq(integrations.id, row.id));
      }

      // Persist the new configuration snapshot for the next diff. IMPORTANT:
      // when this run is the FIRST sighting of a removal (signature mismatch
      // → guard freshly armed), DO NOT overwrite the old config. If we did,
      // next run's diff would compare new-vs-new and see no removals, and
      // the 2-consecutive-runs guard could never fire. We only persist the
      // new snapshot when:
      //   - no removals this run (normal forward progress), OR
      //   - this is the second consecutive run that confirmed + emitted
      //     pace_learned (guard was just cleared).
      const justEmittedLearning =
        diff.removed.length > 0 &&
        refreshState.lastBreakingChange?.signature === currentSignature;
      const safeToPersist = diff.removed.length === 0 || justEmittedLearning;
      if (safeToPersist) {
        await db
          .update(integrations)
          .set({ configuration: newData as any })
          .where(eq(integrations.id, row.id));
      }
    } catch (err) {
      console.error(
        `[r7] workspace ${row.workspaceId} integration ${row.integrationType} failed:`,
        err
      );
    }
  }
}

/**
 * Dispatch the typed probe for the given integration type, wrapped in a
 * 30s Promise.race timeout. T9 probes don't accept AbortController so a
 * hung HTTP call would block the cron iteration indefinitely without this
 * wrapper. A timeout is reported as a retryable failure (not authExpired)
 * — the integration stays active and the next daily pass retries.
 */
async function dispatchProbeWithTimeout(
  type: string,
  ctx: { workspaceId: string; credentials: Record<string, any> }
): Promise<ProbeResult> {
  const probeFn = (() => {
    switch (type) {
      case "linear":
        return () => probeLinear(ctx);
      case "jira":
        return () => probeJira(ctx);
      case "clickup":
        return () => probeClickUp(ctx);
      case "slack":
        return () => probeSlack(ctx);
      // github intentionally absent — see file header
      default:
        return null;
    }
  })();

  if (!probeFn) {
    return {
      ok: false,
      authExpired: false,
      retryable: false,
      reason: `unknown probe type: ${type}`,
    };
  }

  const timeout = new Promise<ProbeResult>((resolve) =>
    setTimeout(
      () =>
        resolve({
          ok: false,
          authExpired: false,
          retryable: true,
          reason: `probe ${type} timed out after ${PROBE_TIMEOUT_MS}ms`,
        }),
      PROBE_TIMEOUT_MS
    )
  );

  // Each per-provider probe returns its own typed ProbeResult<TData>
  // (LinearProbeData, JiraProbeData, etc.). The orchestrator only reads
  // `ok` / `authExpired` / `data` (treated as Record<string, any>), so
  // widening to the default ProbeResult shape here is safe — TS just
  // can't infer the union over heterogeneous generics on its own.
  const result = await Promise.race([probeFn(), timeout]);
  return result as ProbeResult;
}

/**
 * Shallow per-category id-set diff. Both inputs are objects whose values
 * are arrays of `{id, ...}` records (the shape every T9 probe returns
 * for its primary surface lists — teams, projects, channels, etc.).
 *
 * Returns added/removed entries keyed `${category}_${id}` for stable
 * knowledge_key writes (e.g. `teams_t1`, `projects_PROJ-42`).
 */
function diffConfiguration(
  oldConfig: Record<string, any>,
  newData: Record<string, any>
): {
  added: Array<{ key: string; value: unknown }>;
  removed: Array<{ key: string; value: unknown }>;
} {
  const added: Array<{ key: string; value: unknown }> = [];
  const removed: Array<{ key: string; value: unknown }> = [];

  for (const [category, newItems] of Object.entries(newData)) {
    if (!Array.isArray(newItems)) continue;
    const oldItems = Array.isArray(oldConfig[category])
      ? oldConfig[category]
      : [];
    const oldIds = new Set(oldItems.map((i: any) => i.id));
    const newIds = new Set(newItems.map((i: any) => i.id));
    for (const item of newItems) {
      if (!oldIds.has(item.id)) {
        added.push({ key: `${category}_${item.id}`, value: item });
      }
    }
    for (const item of oldItems) {
      if (!newIds.has(item.id)) {
        removed.push({ key: `${category}_${item.id}`, value: item });
      }
    }
  }

  return { added, removed };
}

/**
 * Stable, order-independent signature for a removed-set so the 2-consecutive-
 * runs guard can compare across runs. Sort + pipe-join ensures
 * `{a, b}` and `{b, a}` produce the same signature.
 */
function signatureOfBreaking(
  removed: Array<{ key: string; value: unknown }>
): string {
  return removed
    .map((r) => r.key)
    .sort()
    .join("|");
}
