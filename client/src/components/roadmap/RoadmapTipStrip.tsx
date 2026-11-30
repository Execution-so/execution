import { GripHorizontal, MousePointerClick, X } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";

/**
 * v2 Roadmap tip strip (B2 §2).
 *
 * One-line interaction hints, with an optional control on the right (the
 * dependency toggle). The old "Live · N collaborators" line is gone: there
 * is no presence system behind it.
 *
 * Hidden on mobile (<768px) - there's not enough horizontal room and the
 * interactions it names don't apply to touch.
 */

export type RoadmapTipStripProps = {
  /** Hide button - caller persists the dismissed state if it wants. */
  onDismiss?: () => void;
  /** Rendered at the right end of the strip. */
  children?: React.ReactNode;
};

export function RoadmapTipStrip({ onDismiss, children }: RoadmapTipStripProps) {
  return (
    <div
      data-testid="roadmap-tip-strip"
      // hidden md:flex - mirrors the spec "tip strip hides on mobile"
      className="hidden md:flex"
      style={{
        padding: "10px 14px",
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 10,
        alignItems: "center",
        gap: 18,
        marginBottom: 14,
        font: '500 11.5px/1 var(--sans)',
        color: tokens.fg[4],
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
        <GripHorizontal size={12} style={{ color: tokens.fg.muted }} />
        {roadmapCopy.tip.drag}
      </span>
      <span style={{ width: 1, height: 14, background: tokens.border.default }} />
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
        <MousePointerClick size={12} style={{ color: tokens.accent.violetLight }} />
        {roadmapCopy.tip.rightClick}
      </span>

      <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center" }}>{children}</span>

      {onDismiss && (
        <button
          type="button"
          data-testid="roadmap-tip-dismiss"
          onClick={onDismiss}
          aria-label="Dismiss tips"
          style={{
            background: "transparent",
            border: "none",
            color: tokens.fg.muted,
            cursor: "pointer",
            padding: 2,
            lineHeight: 0,
            marginLeft: 4,
          }}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}
