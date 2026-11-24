import type { CSSProperties } from "react";
import posthog from "posthog-js";
import { usePace } from "@/layouts/pace-context";
import { tokens } from "@/lib/design-tokens";

/**
 * A clickable hint that opens the Pace chat pre-seeded with `prompt`.
 *
 * Used in empty-states and dashboard suggestion strips to give the user a
 * concrete entry-point to Pace ("try asking..."). The card *is* the button -
 * we render a native <button> so it's keyboard-focusable and has built-in
 * activation semantics, and style it as a dashed-border tip card.
 *
 * On click, calls `usePace().openChat(prompt)` - the AppLayout context-based
 * imperative API. The Pace chat widget will receive `prompt` as the initial
 * message in its input field; the user chooses whether to send.
 */
export type SuggestionTipCardProps = {
  /** The prompt to pre-seed into Pace's input on open. */
  prompt: string;
  /** Tailwind class hook for layout / spacing overrides. */
  className?: string;
  /** Inline style overrides. Discouraged - prefer className. */
  style?: CSSProperties;
  /** Source surface for telemetry. */
  surface?: "momentum" | "team";
  /** Workspace id for telemetry. */
  workspaceId?: string;
};

export function SuggestionTipCard({
  prompt,
  className,
  style,
  surface,
  workspaceId,
}: SuggestionTipCardProps) {
  const { openChat } = usePace();
  return (
    <button
      type="button"
      onClick={() => {
        posthog.capture("dashboard_suggestion_tip_click", {
          prompt,
          surface,
          workspaceId,
        });
        openChat(prompt);
      }}
      aria-label={`Suggested prompt for Pace: ${prompt}`}
      data-testid="suggestion-tip-card"
      className={className}
      style={{
        display: "block",
        width: "100%",
        padding: 16,
        background: tokens.bg.subtle,
        border: `1px dashed ${tokens.border.strong}`,
        borderRadius: 10,
        textAlign: "left",
        cursor: "pointer",
        font: '400 14px/1.5 Inter, system-ui, sans-serif',
        color: tokens.fg[3],
        transition: "border-color 120ms, background 120ms",
        ...style,
      }}
    >
      <span style={{ marginRight: 8, color: tokens.accent.violetLight }} aria-hidden="true">
        ✦
      </span>
      <span style={{ fontStyle: "italic" }}>&ldquo;{prompt}&rdquo;</span>
    </button>
  );
}
