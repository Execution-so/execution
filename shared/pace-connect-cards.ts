/**
 * Phase 2A in-chat connect cards - single source of truth for the wire shape.
 *
 * Per [shared-wire-contract-types-pattern.md]: server response types live in
 * `shared/` and are imported by both the server emitter (pulse-chat-stream.ts,
 * pulse.ts) and the client consumer (use-pace-workflow-stream.ts,
 * use-pace-chat.ts, ConnectCard.tsx). Hand-mirroring on the client drifts -
 * this file prevents that.
 *
 * Native allow-list = linear + jira + slack (Phase 2A) + github (Phase 2A.1).
 *   - github lives in github_installations, not integrations: buildConnectCards
 *     and ConnectCard each read its connected state from there.
 *   - clickup's page Connect button is disabled (Phase 2A.2).
 * Composio apps are NOT allow-listed: any composio catalog key can carry a
 * card, so `integrationType` is an open catalog key, not a closed union.
 * See spec §2 + §2.1.
 */

export const PHASE_2A_NATIVE_ALLOW_LIST = ["linear", "jira", "slack", "github"] as const;

export type NativeConnectCardIntegrationType = (typeof PHASE_2A_NATIVE_ALLOW_LIST)[number];

/** integration_catalog.catalog_key - a native allow-listed key OR any composio key. */
export type ConnectCardIntegrationType = string;

export interface ConnectCardWire {
  integrationType: ConnectCardIntegrationType;
  displayName: string;       // from integration_catalog.displayName
  capabilityBlurb: string;   // from integration_catalog.capabilityBlurb
  logoUrl: string | null;    // from integration_catalog.logoUrl (Phase 3 Composio uses this; Phase 2A uses static assets)
}
