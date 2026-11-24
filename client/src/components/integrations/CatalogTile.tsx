import { useState } from "react";
import {
  STATUS_TIER_COPY,
  statusIsConnectable,
  statusTierCopy,
  type CatalogEntryWire,
} from "@shared/integration-catalog";
import { firstTierWith, tierName } from "@shared/tiers";
import { tokens } from "@/lib/design-tokens";
import { Pill } from "@/components/shared/Atoms";

interface Props {
  entry: CatalogEntryWire;
  canConnect: boolean;
  onConnect: (catalogKey: string) => void;
  /** True while this tile's own connect flow (popup/poll) is in flight. */
  isConnecting?: boolean;
  /** Called when the user clicks "Manage" on a connected tile. Optional - only Connected section passes this. */
  onManage?: (entry: CatalogEntryWire) => void;
  /** Pace writes to no tool in this workspace: a verified tile promises reads only. */
  readOnly?: boolean;
}

export function CatalogTile({ entry, canConnect, onConnect, isConnecting = false, onManage, readOnly }: Props) {
  const [logoFailed, setLogoFailed] = useState(false);
  const copy = statusTierCopy(entry.status, readOnly);
  const connectable = statusIsConnectable(entry.status);

  // Defensive 8-cell matrix: an impossible connected×coming_soon cell falls back
  // to the SURFACE connected line; request_access keeps its legacy line.
  const connectedLine =
    entry.connected && entry.status === "coming_soon"
      ? STATUS_TIER_COPY.surface_integration.connectedLine
      : copy.connectedLine;

  // Badge-the-exception: only supported_now carries a tile badge, on connected
  // AND unconnected tiles.
  const showBadge = copy.tileBadge !== null;

  return (
    <div
      data-testid={`catalog-tile-${entry.catalogKey}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: 16,
        borderRadius: 12,
        border: `1px solid ${tokens.border.default}`,
        background: tokens.bg.surface,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {entry.logoUrl && !logoFailed ? (
          <img
            src={entry.logoUrl}
            alt=""
            loading="lazy"
            width={28}
            height={28}
            style={{ borderRadius: 6 }}
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <div
            aria-hidden
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              background: tokens.bg.elevated,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 700,
              color: tokens.fg[3],
              fontSize: 13,
            }}
          >
            {entry.displayName.charAt(0)}
          </div>
        )}
        <span
          style={{
            fontWeight: 600,
            color: tokens.fg[1],
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
          }}
        >
          {entry.displayName}
        </span>
        {showBadge && (
          <Pill
            tone="violet"
            dot={false}
            title={copy.tooltip(entry.displayName)}
            style={{ marginLeft: "auto", cursor: "help", padding: "3px 9px" }}
          >
            {copy.tileBadge}
          </Pill>
        )}
      </div>

      {entry.capabilityBlurb && (
        <p
          style={{
            fontSize: 13,
            color: tokens.fg.muted,
            margin: 0,
            minHeight: 34,
          }}
        >
          {entry.capabilityBlurb}
        </p>
      )}

      {entry.connected ? (
        <div>
          <span style={{ fontSize: 12, color: tokens.status.success, fontWeight: 600 }}>
            ✓ Connected
          </span>
          <span style={{ display: "block", fontSize: 11, color: tokens.fg.muted }}>
            {connectedLine}
          </span>
          {/* PostHog: amber prompt when a project hasn't been selected yet */}
          {entry.needsProjectSelection && onManage && (
            <button
              type="button"
              onClick={() => onManage(entry)}
              style={{
                marginTop: 8,
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                fontWeight: 600,
                padding: "5px 10px",
                borderRadius: 6,
                border: `1px solid ${tokens.status.tonalBorder.amber}`,
                background: tokens.status.tonalBg.amber,
                color: tokens.status.tonalFg.amber,
                cursor: "pointer",
              }}
            >
              ⚠ Pick a project
            </button>
          )}
          {onManage && (
            <button
              type="button"
              onClick={() => onManage(entry)}
              style={{
                marginTop: 8,
                marginLeft: entry.needsProjectSelection ? 8 : 0,
                alignSelf: "flex-start",
                fontSize: 13,
                minHeight: 44,
                padding: "6px 14px",
                borderRadius: 8,
                border: `1px solid ${tokens.border.default}`,
                cursor: "pointer",
                background: "transparent",
                color: tokens.fg[2],
                fontWeight: 500,
              }}
            >
              Manage
            </button>
          )}
        </div>
      ) : connectable ? (
        <button
          type="button"
          disabled={!canConnect || isConnecting}
          aria-busy={isConnecting || undefined}
          onClick={() => onConnect(entry.catalogKey)}
          style={{
            alignSelf: "flex-start",
            fontSize: 13,
            minHeight: 44,
            padding: "6px 14px",
            borderRadius: 8,
            border: "none",
            cursor: canConnect && !isConnecting ? "pointer" : "not-allowed",
            opacity: canConnect ? (isConnecting ? 0.7 : 1) : 0.5,
            background: tokens.accent.violet,
            color: tokens.bg.canvas,
            fontWeight: 500,
          }}
          title={canConnect ? undefined : "Ask an owner or admin to connect"}
        >
          {isConnecting
            ? "Connecting…"
            : entry.lockedBy
              ? `Connect on ${tierName(firstTierWith(entry.lockedBy))}`
              : "Connect"}
        </button>
      ) : (
        // Non-connectable status (coming_soon / request_access) - neutral Pill,
        // NEVER a disabled button. The modal is unreachable for these tiles.
        <Pill tone="neutral" dot={false} style={{ alignSelf: "flex-start" }}>
          {copy.unavailableLabel ?? "Coming soon"}
        </Pill>
      )}
    </div>
  );
}
