import { pool } from "../../../db";
import { STATIC_SKILLS } from "../skills/registry";
import { catalogLogoPath } from "../../integrations/catalog/logo";
import {
  PHASE_2A_NATIVE_ALLOW_LIST,
  type ConnectCardIntegrationType,
  type ConnectCardWire,
} from "@shared/pace-connect-cards";

/**
 * Phase 2A: scan Pace tool-loop results for "integration not connected" signals
 * and emit ConnectCardWire[] for the chat surface.
 *
 * Recognizes THREE unavailable shapes:
 *   - ReadToolResult.unavailable: `{status:"unavailable", reason:string}`
 *     (native read tools like search_linear_issues)
 *   - Composio sentinel: `{status:"unavailable", summary:string}`
 *     (synthesized per-app tools, e.g. notion_search_pages - see
 *     tools/composio/synthesize.ts; do NOT rename `summary`, the ⚠️ line and
 *     surface-proposed-action.ts read it)
 *   - LoadSkillSentinel.unavailable: `{status:"unavailable", requested:string[],
 *     available:string[], summary:string}` (lazy mode - the failing tool is
 *     `load_skill`; requested names are `linear` / `composio:notion` / ...)
 *
 * Resolution to a catalog key:
 *   - native tool/skill name → STATIC_SKILLS gate.type, filtered by the
 *     PHASE_2A_NATIVE_ALLOW_LIST
 *   - `composio:<key>` skill name → `<key>` (only matches composio-substrate rows)
 *   - unknown tool name → looked up in integration_catalog.supported_actions
 *     (the same rows synthesize.ts builds the tool from), composio rows only
 *
 * Single combined SQL query - catalog lookup + tool-name mapping + native
 * substrate check + connected-mid-response double-check via NOT EXISTS. A row
 * in `error` / `disconnected` does NOT suppress the card: that is the
 * reconnect path (#197 flips expired Composio accounts to `error`).
 *
 * GitHub (Phase 2A.1) is the App, not an `integrations` row: it is connected
 * when this workspace has a `github_installations` row (that table has no
 * status column, a row's existence means installed, as in catalog-store.ts).
 *
 * Iron rule: workspaceId-scoped on every read. Catalog rows are global, but
 * the NOT EXISTS subquery filters by workspaceId.
 */

type ToolResultEntry = {
  name: string;
  result: unknown;
};

export interface BuildConnectCardsInput {
  workspaceId: string;
  toolResults: ToolResultEntry[];
}

const ALLOW_LIST: ReadonlySet<string> = new Set(PHASE_2A_NATIVE_ALLOW_LIST);
const COMPOSIO_SKILL_PREFIX = "composio:";

function nativeGateType(skill: (typeof STATIC_SKILLS)[number] | undefined): ConnectCardIntegrationType | null {
  if (!skill?.gate) return null;
  // The GitHub App gate carries no `type`: its catalog key is "github".
  const type = skill.gate.kind === "github" ? "github" : skill.gate.kind === "oauth" ? skill.gate.type : null;
  return type && ALLOW_LIST.has(type) ? type : null;
}

/** Ordered mention: a catalog key we already know, or a tool name the catalog must resolve. */
type Mention = { native: string } | { composio: string } | { tool: string };

/**
 * Map one unavailable signal → Mention (or null when it can never yield a card).
 *   - static tool/skill name: native gate type, allow-listed
 *   - `composio:<key>`: the key
 *   - unknown tool name: candidate synthesized composio tool (resolved in SQL)
 */
function mentionForSkillName(skillName: string): Mention | null {
  if (skillName.startsWith(COMPOSIO_SKILL_PREFIX)) {
    return { composio: skillName.slice(COMPOSIO_SKILL_PREFIX.length) };
  }
  const t = nativeGateType(STATIC_SKILLS.find((s) => s.name === skillName));
  return t ? { native: t } : null;
}

function mentionForToolName(toolName: string): Mention | null {
  const skill = STATIC_SKILLS.find((s) => s.toolNames.includes(toolName));
  if (!skill) return { tool: toolName }; // not static → maybe a synthesized composio tool
  const t = nativeGateType(skill);
  return t ? { native: t } : null;
}

function isUnavailable(result: unknown): result is { status: "unavailable"; reason?: string; summary?: string; requested?: unknown } {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as any).status === "unavailable" &&
    (typeof (result as any).reason === "string" || typeof (result as any).summary === "string")
  );
}

export async function buildConnectCards(
  input: BuildConnectCardsInput
): Promise<ConnectCardWire[]> {
  // === Step 1: scan toolResults → ordered mentions ===
  const mentions: Mention[] = [];
  for (const entry of input.toolResults) {
    if (!isUnavailable(entry.result)) continue;
    if (entry.name === "load_skill" && Array.isArray(entry.result.requested)) {
      // Lazy-mode path - iterate the requested skill names
      for (const skillName of entry.result.requested) {
        if (typeof skillName !== "string") continue;
        const m = mentionForSkillName(skillName);
        if (m) mentions.push(m);
      }
    } else {
      const m = mentionForToolName(entry.name);
      if (m) mentions.push(m);
    }
  }
  if (mentions.length === 0) return [];

  const nativeKeys = mentions.flatMap((m) => ("native" in m ? [m.native] : []));
  const composioKeys = mentions.flatMap((m) => ("composio" in m ? [m.composio] : []));
  const toolNames = mentions.flatMap((m) => ("tool" in m ? [m.tool] : []));

  // === Step 2: single combined SQL - catalog lookup + tool-name mapping + connected double-check ===
  // Use pool.query (native node-postgres) so $n::text[] binds the JS array
  // cleanly - Drizzle's sql tag expands arrays as ($1, $2, ...) tuples which
  // break the ::text[] cast. This pattern matches server/lib/pace/memory/storage.ts.
  type CatalogRow = {
    catalog_key: string;
    display_name: string;
    capability_blurb: string | null;
    logo_url: string | null;
    matched_tools: string[];
  };
  const result = await pool.query<CatalogRow>(
    `
    SELECT
      ic.catalog_key,
      ic.display_name,
      ic.capability_blurb,
      ic.logo_url,
      ARRAY(
        SELECT a->>'paceToolName' FROM jsonb_array_elements(ic.supported_actions) a
        WHERE a->>'paceToolName' = ANY($3::text[])
      ) AS matched_tools
    FROM integration_catalog ic
    WHERE (
        (ic.substrate = 'native' AND ic.catalog_key = ANY($1::text[]))
        OR (ic.substrate = 'composio' AND (
          ic.catalog_key = ANY($2::text[])
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(ic.supported_actions) a
            WHERE a->>'paceToolName' = ANY($3::text[])
          )
        ))
      )
      AND NOT EXISTS (
        SELECT 1 FROM integrations i
        WHERE i.workspace_id = $4
          AND i.status = 'active'
          AND i.integration_type = ic.catalog_key
      )
      AND NOT (
        ic.catalog_key = 'github'
        AND EXISTS (SELECT 1 FROM github_installations gi WHERE gi.workspace_id = $4)
      )
    `,
    [nativeKeys, composioKeys, toolNames, input.workspaceId]
  );

  // === Step 3: resolve mentions in order, dedupe by catalog key ===
  const byKey = new Map<string, CatalogRow>();
  const byTool = new Map<string, CatalogRow>();
  for (const r of result.rows) {
    byKey.set(r.catalog_key, r);
    for (const t of r.matched_tools) byTool.set(t, r);
  }

  const seen = new Set<string>();
  const out: ConnectCardWire[] = [];
  for (const m of mentions) {
    const row = "tool" in m ? byTool.get(m.tool) : byKey.get("native" in m ? m.native : m.composio);
    if (!row || seen.has(row.catalog_key)) continue; // suppressed by NOT EXISTS, OR catalog missing this row (graceful skip)
    seen.add(row.catalog_key);
    out.push({
      integrationType: row.catalog_key,
      displayName: row.display_name,
      capabilityBlurb: row.capability_blurb ?? "",
      logoUrl: catalogLogoPath(row.catalog_key, row.logo_url),
    });
  }
  return out;
}
