// shared/integration-catalog.ts
import { z } from "zod";
import type { TierFeature } from "./tiers";

/**
 * The 7 generic Composio tool templates (spec §5.7 / §17). A catalog row's
 * `supportedActions` picks templates + binds Composio action slugs. Phase 3C
 * turns these rows into live Pace tools at runtime; 3A only stores + validates.
 */
export const CATALOG_TEMPLATES = [
  "searchRecords",
  "getRecord",
  "listCategories",
  "createRecord",
  "updateRecord",
  "sendMessage",
  "appendNote",
] as const;
export type CatalogTemplate = (typeof CATALOG_TEMPLATES)[number];

/**
 * Pragmatic JSON-Schema object validator (R1/R10) — the real Composio action
 * input schema, stored on an ActionMapping. We validate the load-bearing shape
 * (object + properties record + optional string[] required) and pass the rest
 * through; full JSON-Schema validation is YAGNI here.
 */
export const jsonSchemaObjectSchema = z
  .object({
    type: z.literal("object"),
    properties: z.record(z.unknown()),
    required: z.array(z.string()).optional(),
  })
  .passthrough();
export type JsonSchemaObject = z.infer<typeof jsonSchemaObjectSchema>;

/** One Pace-tool ↔ Composio-action binding stored in integration_catalog.supportedActions. */
export const actionMappingSchema = z.object({
  paceToolName: z.string().min(1).max(64),
  composioActionName: z.string().min(1).max(120),
  template: z.enum(CATALOG_TEMPLATES),
  description: z.string().min(1).max(280),
  parallelSafe: z.boolean(),
  requiresApproval: z.boolean(),
  // R1: the action's REAL Composio input schema (from getRawComposioTools().inputParameters),
  // pruned (R10), seeded by the import step. Absent → synthesis falls back to the template shape.
  paramsSchema: jsonSchemaObjectSchema.optional(),
  // Humanized entity-noun label for the capability surface (reads only). Optional/additive
  // so existing supportedActions rows validate; absent rows are humanized on read.
  displayLabel: z.string().min(1).max(60).optional(),
  // Phase 2: present only on derived create-writes. Drives the WRITES exposure gate.
  writeKind: z.enum(["create"]).optional(),
  // The Composio toolkit version paramsSchema was fetched at. Execution pins to it so a new
  // upstream version cannot change an action under a stored schema; a re-derive or deploy
  // re-seed moves both together. Absent (hand-authored schema, rows seeded before this) runs "latest".
  composioVersion: z.string().min(1).max(40).optional(),
});
export type ActionMapping = z.infer<typeof actionMappingSchema>;

export const supportedActionsSchema = z.array(actionMappingSchema);

/** String unions mirroring the pgEnums in shared/schema.ts (kept in sync by hand). */
export type IntegrationSubstrate = "native" | "mcp" | "composio" | "pipedream";
export type IntegrationCatalogStatus = "supported_now" | "surface_integration" | "request_access" | "coming_soon";
export type IntegrationCategory =
  | "productivity" | "communication" | "crm" | "engineering"
  | "analytics" | "design" | "finance" | "hr" | "other";

/**
 * Read-API DTO for the Browse tab (Phase 3D consumes this). Deliberately does
 * NOT carry `substrate` — the positioning rule (spec §12) makes substrate
 * System-Admin-only, and the Browse tab renders identically regardless of
 * substrate (§5.5.3), deciding Connect vs Request-access from `status` alone.
 * A System-Admin substrate badge gets its own admin-scoped endpoint later
 * (§5.4 / T26), not this workspace-facing payload.
 */
export interface CatalogEntryWire {
  catalogKey: string;
  displayName: string;
  category: IntegrationCategory;
  status: IntegrationCatalogStatus;
  logoUrl: string | null;
  capabilityBlurb: string | null;
  /** true when this workspace already has an active integration of this key. */
  connected: boolean;
  /** Set when the workspace's tier does not connect this tool: the feature it needs. */
  lockedBy?: TierFeature;
  /** PostHog only: connected but no project chosen yet → show the project picker. */
  needsProjectSelection?: boolean;
  // Capability surface — present ONLY when PACE_CAPABILITY_SURFACE_ENABLED is on AND connected.
  connectedIntegrationId?: string | null;
  capabilities?: string[];
  suggestedPrompt?: string | null;
  deriveState?: "ready" | "learning" | "failed";
}

/** Query filters for the catalog read API (Browse tab search/grid + future bulk catalog). */
export interface CatalogQuery {
  status?: IntegrationCatalogStatus;
  category?: IntegrationCategory;
  search?: string; // case-insensitive match on displayName
  keys?: string[]; // additive: restrict to these exact catalogKeys (roster one-request resolve)
  limit?: number; // default 100, max 200
  offset?: number; // default 0
  connectedOnly?: boolean;
  connectable?: boolean;
}

/** Read-API response for the Browse tab: a page of entries + the total matching count. */
export interface CatalogListResponse {
  entries: CatalogEntryWire[];
  total: number;
}

/** Browse status-tier copy + connectability. SINGLE SOURCE for tile + modal + panel.
 *  FINALIZED by /gstack-plan-design-review 2026-06-05 (decisions D8/D10/D11) — voice-checked
 *  (Pace voice: observational, never judgmental). Badge-the-exception: only supported_now carries a tile badge;
 *  the surface tier is DESCRIBED (connectedLine/tooltip/modal), never labeled. Exhaustively
 *  typed over the enum — a missing key would crash on the first legacy row. */
export const STATUS_TIER_COPY = {
  supported_now: {
    tileBadge: "Verified",
    connectedLine: "Verified — hand-tested reads & writes",
    tooltip: (n: string) => `Our team hand-tests Pace's reads and writes for ${n}. Writes always ask for your approval before they run.`,
    modalSentence: (n: string) => `You'll authorize access in a popup. Pace's ${n} toolkit is hand-tested — it can read your data right away, and anything it writes asks for your approval first.`,
    // Never rendered: this status is always connectable, so the tile's neutral
    // pill branch (see unavailableLabel) never reaches it.
    unavailableLabel: null,
  },
  surface_integration: {
    tileBadge: null,
    connectedLine: "Core actions auto-mapped",
    tooltip: (n: string) => `Pace maps ${n}'s core actions automatically when you connect. Reads come first; coverage varies by app, and any write asks for approval.`,
    modalSentence: (n: string) => `You'll authorize access in a popup. Once connected, Pace maps ${n}'s core actions automatically — typically searching and reading records.`,
    unavailableLabel: null,
  },
  coming_soon: {
    tileBadge: null, // action slot renders the neutral "Coming soon" pill instead of Connect
    connectedLine: "Core actions auto-mapped", // defensive: impossible connected cell falls back to surface
    tooltip: (n: string) => `${n} isn't connectable yet.`,
    modalSentence: (n: string) => `${n} isn't connectable yet.`, // modal unreachable for this status
    unavailableLabel: "Coming soon",
  },
  request_access: {
    tileBadge: null,
    connectedLine: "Pace support rolling out", // legacy pre-backfill rows only
    tooltip: (n: string) => `${n} isn't connectable yet.`,
    modalSentence: (n: string) => `${n} isn't connectable yet.`,
    unavailableLabel: "Request access",
  },
} satisfies Record<IntegrationCatalogStatus, {
  tileBadge: string | null;
  connectedLine: string;
  tooltip: (n: string) => string;
  modalSentence: (n: string) => string;
  /** Neutral tile pill text for a non-connectable status (D10). Null for the
   *  two connectable statuses, which never render that branch. */
  unavailableLabel: string | null;
}>;

/**
 * A tier's copy for one workspace. Where Pace writes to no tool (Cloud Free,
 * self-host), a verified tool's lines promise reads and nothing more.
 */
export function statusTierCopy(status: IntegrationCatalogStatus, readOnly = false) {
  const copy = STATUS_TIER_COPY[status];
  if (!readOnly || status !== "supported_now") return copy;
  return {
    ...copy,
    connectedLine: "Verified, hand-tested reads",
    tooltip: (n: string) => `Our team hand-tests Pace's reads for ${n}.`,
    modalSentence: (n: string) =>
      `You'll authorize access in a popup. Pace's ${n} toolkit is hand-tested, and it can read your data right away.`,
  };
}

/** D10: the ONE connectability rule. Tile, modal, and tests consume this — never inline status checks. */
export function statusIsConnectable(s: IntegrationCatalogStatus): boolean {
  return s === "supported_now" || s === "surface_integration";
}
