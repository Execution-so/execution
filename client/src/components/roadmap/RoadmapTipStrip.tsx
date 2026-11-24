import { GripHorizontal, MousePointerClick, X } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { roadmapCopy } from "@/lib/copy/roadmap";

/**
 * v2 Roadmap tip strip (B2 §2).
 *
 * One-line interaction hints + a "Live · N collaborators" presence
 * indicator on the right. Drag-to-reschedule + right-click-to-link are
 * actually deferred at the implementation level (see Roadmap.tsx TODO),
 * but the affordances are mentioned here so the design intent is visible
 * to users and the strip occupies the visual slot reserved for it.
 *
 * Hidden on mobile (<768px) - there's not enough horizontal room and the
 * deferred interactions don't apply to touch.
 */

export type RoadmapTipStripProps = {
  /**
   * Number of collaborators currently online. Until a real presence
   * system is wired in, callers pass `1` (a stub for "you").
   */
  presenceCount: number;
  /** Hide button - caller persists the dismissed state if it wants. */
  onDismiss?: () => void;
};

export function RoadmapTipStrip({ presenceCount, onDismiss }: RoadmapTipStripProps) {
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
        font: '500 11.5px/1 Inter, system-ui, sans-serif',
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

      <span
        data-testid="roadmap-presence"
        style={{
          marginLeft: "auto",
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          font: '500 11px/1 "JetBrains Mono", ui-monospace, monospace',
          color: tokens.accent.violetLight,
        }}
      >
        <span
          aria-hidden
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            background: tokens.accent.violetLight,
            boxShadow: `0 0 6px ${tokens.accent.violetLight}`,
          }}
        />
        {/*
          TODO(B2): wire this to a real presence system once one exists.
          Until then, callers pass `1` so the strip reads "Live · 1 collaborator online"
          instead of the misleading 12-collaborator number from the design file.
        */}
        {roadmapCopy.presence(presenceCount)}
      </span>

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
