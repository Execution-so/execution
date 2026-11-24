// server/lib/integrations/catalog/catalog-store.ts
import { and, asc, count, eq, exists, ilike, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../../db";
import { githubInstallations, integrationCatalog, integrations } from "@shared/schema";
import type { ActionMapping, CatalogEntryWire, CatalogQuery } from "@shared/integration-catalog";
import { isCapabilitySurfaceEnabled } from "../capability-surface-flag";
import { composioCapabilityFields, nativeTools } from "../../../edition-apps";
import { NATIVE_KEYS } from "./seed-native";
import { catalogLogoPath } from "./logo";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

// Native tools this edition does not connect (Slack and ClickUp in the free
// edition). Their rows stay, since integrations.integration_type points at them;
// the catalog leaves them out, so no screen offers them.
const HIDDEN_NATIVE_KEYS = NATIVE_KEYS.filter((key) => nativeTools && !(key in nativeTools));

/**
 * Escapes ILIKE pattern metacharacters (`%`, `_`, `\`) in a raw search string
 * so it matches literally instead of as a wildcard pattern. Exported for unit
 * tests.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Shared status/category/search/keys filter set so the list + count queries never drift. */
function buildCatalogFilters(query: Pick<CatalogQuery, "status" | "category" | "search" | "keys">): SQL[] {
  const filters: SQL[] = [];
  if (HIDDEN_NATIVE_KEYS.length) filters.push(notInArray(integrationCatalog.catalogKey, HIDDEN_NATIVE_KEYS));
  if (query.status) filters.push(eq(integrationCatalog.status, query.status));
  if (query.category) filters.push(eq(integrationCatalog.category, query.category));
  if (query.search && query.search.trim()) {
    filters.push(ilike(integrationCatalog.displayName, `%${escapeLike(query.search.trim())}%`));
  }
  if (query.keys && query.keys.length > 0) {
    filters.push(inArray(integrationCatalog.catalogKey, query.keys));
  }
  return filters;
}

/**
 * Returns the integration catalog (native + composio) with a per-workspace
 * `connected` flag (true when an active integration of that catalog_key exists in
 * the workspace). Sorted by status priority then display name so the Browse tab
 * (3D) renders supported_now first. Supports status/category/search filtering and
 * limit/offset so the contract survives the ~1000-row request_access import that
 * lands in 3B/3C (CLAUDE.md: list endpoints paginate). Read-only; no credentials,
 * no substrate (positioning rule §12).
 */
export async function getIntegrationCatalogForWorkspace(
  workspaceId: string,
  query: CatalogQuery = {},
): Promise<CatalogEntryWire[]> {
  const limit = Math.min(Math.max(1, query.limit ?? DEFAULT_LIMIT), MAX_LIMIT);
  const offset = Math.max(0, query.offset ?? 0);

  const filters = buildCatalogFilters(query);

  // exists(...) subqueries replace the old LEFT JOIN on `integrations`. That join
  // emitted one result row per MATCHING integration row, so a workspace holding
  // two active integrations of one catalog_key duplicated that catalog row. A
  // correlated exists() is a single boolean per catalog row no matter how many
  // integrations match, so the query is single-row-per-catalog-row by construction.
  // GitHub App installs live in `githubInstallations`, not `integrations` (that
  // table has no status column, a row's mere existence means connected, mirroring
  // storage.ts's hasAnyIntegration), so the github catalog key also checks it.
  const activeIntegrationOfKey = db
    .select({ one: sql`1` })
    .from(integrations)
    .where(
      and(
        eq(integrations.integrationType, integrationCatalog.catalogKey),
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.status, "active"),
      ),
    );
  const activeGithubInstall = db
    .select({ one: sql`1` })
    .from(githubInstallations)
    .where(eq(githubInstallations.workspaceId, workspaceId));
  const connectedSql = or(
    exists(activeIntegrationOfKey),
    and(eq(integrationCatalog.catalogKey, "github"), exists(activeGithubInstall))!,
  )!;

  // connectedOnly + connectable go ONLY into the list query — never the count / shared buildCatalogFilters.
  const baseList = query.connectedOnly ? [...filters, connectedSql] : filters;
  const listFilters = query.connectable
    ? [...baseList, inArray(integrationCatalog.status, ["supported_now", "surface_integration"])]
    : baseList;

  const rows = await db
    .select({
      catalogKey: integrationCatalog.catalogKey,
      displayName: integrationCatalog.displayName,
      category: integrationCatalog.category,
      status: integrationCatalog.status,
      logoUrl: integrationCatalog.logoUrl,
      capabilityBlurb: integrationCatalog.capabilityBlurb,
      supportedActions: integrationCatalog.supportedActions,
      actionsDerivedAt: integrationCatalog.actionsDerivedAt,
      connected: connectedSql,
      // Scalar (LIMIT 1) subqueries, not a join, same anti-duplication reasoning
      // as `connected` above. Only `integrations` carries an id/configuration to
      // surface (a bare githubInstallations row has neither), so a github entry
      // connected only via githubInstallations reports connectedId: null.
      connectedId: sql<string | null>`(
        select ${integrations.id} from ${integrations}
        where ${integrations.integrationType} = ${integrationCatalog.catalogKey}
          and ${integrations.workspaceId} = ${workspaceId}
          and ${integrations.status} = 'active'
        limit 1
      )`,
      connectedConfig: sql<unknown>`(
        select ${integrations.configuration} from ${integrations}
        where ${integrations.integrationType} = ${integrationCatalog.catalogKey}
          and ${integrations.workspaceId} = ${workspaceId}
          and ${integrations.status} = 'active'
        limit 1
      )`,
    })
    .from(integrationCatalog)
    .where(listFilters.length ? and(...listFilters) : undefined)
    .orderBy(
      // supported_now (0) → surface_integration (1) → request_access (2) → coming_soon (3), then name.
      sql`CASE ${integrationCatalog.status}
            WHEN 'supported_now' THEN 0
            WHEN 'surface_integration' THEN 1
            WHEN 'request_access' THEN 2
            ELSE 3 END`,
      asc(integrationCatalog.displayName),
    )
    .limit(limit)
    .offset(offset);

  const surfaceOn = isCapabilitySurfaceEnabled();
  return rows.map((r) => {
    const connected = Boolean(r.connected);
    const base = {
      catalogKey: r.catalogKey,
      displayName: r.displayName,
      category: r.category as CatalogEntryWire["category"],
      status: r.status as CatalogEntryWire["status"],
      logoUrl: catalogLogoPath(r.catalogKey, r.logoUrl),
      capabilityBlurb: nativeTools?.[r.catalogKey]?.blurb ?? r.capabilityBlurb ?? null,
      connected,
      ...(r.catalogKey === "posthog" && connected && !(r.connectedConfig as any)?.posthogProjectId
        ? { needsProjectSelection: true as const }
        : {}),
    } as CatalogEntryWire;
    if (!surfaceOn || !connected) return base; // OMIT keys (not null), Browse parity
    const fields = composioCapabilityFields({
      catalogKey: r.catalogKey,
      displayName: r.displayName,
      actionsDerivedAt: r.actionsDerivedAt ?? null,
      supportedActions: (r.supportedActions as ActionMapping[] | null) ?? [],
    });
    return fields ? { ...base, connectedIntegrationId: r.connectedId, ...fields } : base;
  });
}

/**
 * Total catalog rows matching the same status/category/search filters (no pagination).
 * Used by the Browse tab for "Search N integrations" display and pagination UI.
 * `workspaceId` is accepted for signature symmetry with `getIntegrationCatalogForWorkspace`
 * (the catalog itself is workspace-agnostic).
 */
export async function getIntegrationCatalogCount(
  workspaceId: string,
  query: Pick<CatalogQuery, "status" | "category" | "search" | "keys"> = {},
): Promise<number> {
  const filters = buildCatalogFilters(query);
  const rows = await db
    .select({ n: count() })
    .from(integrationCatalog)
    .where(filters.length ? and(...filters) : undefined);
  return rows[0]?.n ?? 0;
}

/** Per-connected-tool read context for the agentic metric resolver (Task 6).
 *  One row per ACTIVE integration in the workspace joined to its catalog entry,
 *  exposing the typed `category` + raw `supportedActions` + `actionsDerivedAt`
 *  (which the public `getIntegrationCatalogForWorkspace` wire intentionally
 *  omits). Discrete pool op — never wrapped in a transaction. */
export interface ConnectedReadContext {
  catalogKey: string;
  category: string;
  supportedActions: ActionMapping[];
  actionsDerivedAt: Date | null;
}
export async function getConnectedReadContext(
  workspaceId: string,
): Promise<ConnectedReadContext[]> {
  const rows = await db
    .select({
      catalogKey: integrationCatalog.catalogKey,
      category: integrationCatalog.category,
      supportedActions: integrationCatalog.supportedActions,
      actionsDerivedAt: integrationCatalog.actionsDerivedAt,
    })
    .from(integrations)
    .innerJoin(
      integrationCatalog,
      eq(integrations.integrationType, integrationCatalog.catalogKey),
    )
    .where(
      and(eq(integrations.workspaceId, workspaceId), eq(integrations.status, "active")),
    );
  return rows.map((r) => ({
    catalogKey: r.catalogKey,
    category: r.category as string,
    supportedActions: (r.supportedActions as ActionMapping[] | null) ?? [],
    actionsDerivedAt: r.actionsDerivedAt ?? null,
  }));
}
