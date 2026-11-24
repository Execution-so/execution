import { ReactNode, useState } from "react";
import { X } from "lucide-react";
import { tokens } from "@/lib/design-tokens";

/**
 * Inline AI-nudge block. The "Pace says" callout that lives INSIDE other
 * cards/rows - never as a sticky strip, floating bubble, or page-level
 * callout (D4). Those compete with the FAB and the AttentionStrip pattern.
 *
 * Visual spec is locked at D10. No tone variants are
 * exposed; if a future urgency tone is needed, refactor the primitive
 * rather than extending it ad-hoc.
 *
 * Phase A surfaces: every Drift finding card.
 * Phase B surfaces: most-drifted plan row in Plans table; blocked
 *                   initiative rows in Initiatives table.
 *
 * Props:
 *   children - body copy (string or rich nodes)
 *   dismissible - show an X button that hides the callout locally
 *   anchor - optional href (a `<a>` wraps the body for "click to open
 *                 the related thing"; honors openInNew via target="_blank"
 *                 + rel="noopener" when starts with http)
 */

export type PaceSaysProps = {
  children: ReactNode;
  dismissible?: boolean;
  anchor?: string;
  /** Optional override for the header text. Defaults to "PACE SAYS". */
  label?: string;
  /** Optional persistence callback. Fires BEFORE the local setDismissed(true) so the
   *  consumer can save the dismissal (e.g. to user prefs) and still get the immediate
   *  hide. Backwards-compatible: consumers passing only `dismissible` keep working. */
  onDismiss?: () => void;
};

export function PaceSays({
  children,
  dismissible = false,
  anchor,
  label = "PACE SAYS",
  onDismiss,
}: PaceSaysProps) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const inner = (
    <div
      style={{
        font: '400 13px/1.5 Inter, system-ui, sans-serif',
        color: tokens.fg[4],
      }}
    >
      {children}
    </div>
  );

  const anchorIsExternal = anchor?.startsWith("http");

  return (
    <div
      data-testid="pace-says"
      style={{
        position: "relative",
        padding: "10px 12px",
        background: tokens.bg.subtle,
        borderLeft: `2px solid ${tokens.accent.violetLight}`,
        borderRadius: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 4,
        }}
      >
        <span
          data-testid="pace-says-header"
          style={{
            font: '500 10.5px/1 "JetBrains Mono", ui-monospace, Menlo, monospace',
            letterSpacing: "0.1em",
            color: tokens.accent.violetLight,
            textTransform: "uppercase",
          }}
        >
          {label}
        </span>
        {dismissible && (
          <button
            type="button"
            data-testid="pace-says-dismiss"
            aria-label="Dismiss"
            onClick={() => {
              onDismiss?.();
              setDismissed(true);
            }}
            style={{
              background: "transparent",
              border: "none",
              color: tokens.fg.muted,
              cursor: "pointer",
              padding: 2,
              lineHeight: 0,
            }}
          >
            <X size={12} />
          </button>
        )}
      </div>
      {anchor ? (
        <a
          href={anchor}
          {...(anchorIsExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          style={{ textDecoration: "none", color: "inherit" }}
          data-testid="pace-says-anchor"
        >
          {inner}
        </a>
      ) : (
        inner
      )}
    </div>
  );
}
