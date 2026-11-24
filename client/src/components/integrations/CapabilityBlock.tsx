import { useState } from "react";
import { Pill } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";

type DeriveState = "ready" | "learning" | "failed";

interface Props {
  appName: string;
  capabilities?: string[];
  deriveState?: DeriveState;
  loading?: boolean;
  onRetry?: () => void;
}

const MAX_CHIPS = 4;

export function CapabilityBlock({
  appName,
  capabilities = [],
  deriveState = "ready",
  loading,
  onRetry,
}: Props) {
  const [expanded, setExpanded] = useState(false);

  if (loading) {
    return (
      <div data-testid="capability-skeleton" style={{ display: "flex", gap: 6 }}>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            style={{
              width: 64,
              height: 22,
              borderRadius: 999,
              background: tokens.bg.elevated,
              display: "inline-block",
            }}
          />
        ))}
      </div>
    );
  }

  if (deriveState === "learning") {
    return (
      <div style={{ display: "flex", gap: 10, alignItems: "center", color: tokens.fg[3], fontSize: 13 }}>
        <span>Pace is still mapping this app.</span>
        {onRetry && (
          <button onClick={onRetry} style={retryStyle}>
            Try again
          </button>
        )}
      </div>
    );
  }

  if (deriveState === "failed") {
    return (
      <div style={{ display: "flex", gap: 10, alignItems: "center", color: tokens.fg[3], fontSize: 13 }}>
        <span>Pace couldn't read your {appName} yet.</span>
        {onRetry && <button onClick={onRetry} style={retryStyle}>Try again</button>}
      </div>
    );
  }

  // ready + 0 capabilities → render nothing (parent row shows "Connected ✓")
  if (!capabilities.length) return null;

  const shown = expanded ? capabilities : capabilities.slice(0, MAX_CHIPS);
  const overflow = capabilities.length - shown.length;
  const label = `Pace can explore your ${appName}: ${capabilities.join(", ")}`;

  return (
    <div
      aria-label={label}
      style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}
    >
      <span aria-hidden style={{ color: tokens.fg[3], fontSize: 12, marginRight: 4 }}>
        Pace can explore your {appName}:
      </span>
      {shown.map((c) => (
        <span aria-hidden key={c}>
          <Pill
            tone="neutral"
            dot={false}
            style={{
              maxWidth: 160,
              overflow: "hidden",
              textOverflow: "ellipsis",
              display: "inline-block",
            }}
            title={c}
          >
            {c}
          </Pill>
        </span>
      ))}
      {!expanded && overflow > 0 && (
        <button
          onClick={() => setExpanded(true)}
          aria-label={`Show ${overflow} more`}
          style={moreStyle}
        >
          +{overflow}
        </button>
      )}
    </div>
  );
}

const retryStyle = {
  minHeight: 44,
  padding: "0 10px",
  background: "transparent",
  color: tokens.accent.violetLight,
  border: "none",
  cursor: "pointer",
  font: `500 13px/1 ${tokens.font.sans}`,
} as const;

const moreStyle = {
  minHeight: 28,
  minWidth: 44,
  padding: "4px 10px",
  borderRadius: 999,
  background: tokens.status.tonalBg.neutral,
  border: `1px solid ${tokens.border.default}`,
  color: tokens.fg[3],
  cursor: "pointer",
  font: `500 12px/1 ${tokens.font.sans}`,
} as const;
