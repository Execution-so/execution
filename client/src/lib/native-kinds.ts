import { composioApps } from "@/edition";
import { useFeature } from "@/hooks/use-feature";

/**
 * True when this workspace connects apps through the app catalog: the edition
 * ships it and the workspace's tier includes it.
 */
export function useCatalogApps(): boolean {
  return useFeature("composioApps") && composioApps;
}

/**
 * Integration kinds that connect through their own OAuth app rather than
 * the app catalog. Linear moved to the catalog on 2026-09-16; a workspace
 * without the catalog (the free edition, Cloud Free, Cloud Team) connects it
 * natively, so Linear connects on every tier.
 */
export function isNativeKind(catalogKey: string, catalogApps: boolean): boolean {
  return ["jira", "clickup", "slack"].includes(catalogKey) || (!catalogApps && catalogKey === "linear");
}
