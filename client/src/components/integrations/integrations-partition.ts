import type { CatalogEntryWire, IntegrationCategory } from "@shared/integration-catalog";

export interface PartitionedCatalog {
  connected: CatalogEntryWire[];
  recommended: CatalogEntryWire[];
  browse: CatalogEntryWire[];
}

/**
 * Default-view partition. request_access/coming_soon are excluded (long tail = search/category only).
 *
 * NOTE: IntegrationsCatalog renders CONNECTED from a separate connectedOnly query
 * (the browse page is paginated and would miss off-page connected apps), so the
 * `connected` bucket here is unused by that consumer - but the `if (e.connected)`
 * branch is LOAD-BEARING: it diverts connected rows out of recommended/browse,
 * which is what keeps each tool appearing exactly once. Don't drop it.
 */
export function partitionCatalog(entries: CatalogEntryWire[]): PartitionedCatalog {
  const connected: CatalogEntryWire[] = [];
  const recommended: CatalogEntryWire[] = [];
  const browse: CatalogEntryWire[] = [];
  for (const e of entries) {
    if (e.connected) connected.push(e);
    else if (e.status === "supported_now") recommended.push(e);
    else if (e.status === "surface_integration") browse.push(e);
  }
  return { connected, recommended, browse };
}

/**
 * Browse's groups: one per category that holds an app, alphabetical, with
 * "other" (the catalog's name for no category) last. Apps keep their order.
 */
export function groupByCategory(entries: CatalogEntryWire[]): [IntegrationCategory, CatalogEntryWire[]][] {
  const groups = new Map<IntegrationCategory, CatalogEntryWire[]>();
  for (const e of entries) groups.set(e.category, [...(groups.get(e.category) ?? []), e]);
  return Array.from(groups).sort(
    ([a], [b]) => Number(a === "other") - Number(b === "other") || a.localeCompare(b),
  );
}
