import type { CSSProperties } from "react";
import posthog from "posthog-js";
import { Button } from "@/components/shared/Atoms";
import { usePace } from "@/layouts/pace-context";

/**
 * Primary CTA that opens the Pace chat widget. Lives in dashboard headers and
 * empty-states where we want to draw the eye to "talk to your strategic
 * co-pilot" rather than just chat-from-the-FAB.
 *
 * Uses the shared `Button` primitive with `variant="primary-gradient"` (the
 * Pace-brand gradient surface). The trailing `⌘ K` mono-tag was removed
 * because the real ⌘K opens the command palette, not Pace - misleading.
 *
 * On click, calls `usePace().openChat()` - the existing imperative API the
 * AppLayout exposes via React context. The chat widget owns slide-up state;
 * we just signal intent. Pass `initialMessage` (rare) to pre-seed a prompt
 * into the input on open.
 */
export type AskPaceButtonProps = {
  /** Visible label on the button - defaults to "Ask Pace". */
  label?: string;
  /** Optional pre-seeded message to pass through to openChat(). */
  initialMessage?: string;
  /** Tailwind class hook for layout / spacing overrides. */
  className?: string;
  /** Inline style overrides. Discouraged - prefer className. */
  style?: CSSProperties;
  /** Source surface for telemetry. */
  surface?: "momentum" | "team";
  /** Workspace id for telemetry. */
  workspaceId?: string;
};

export function AskPaceButton({
  label = "Ask Pace",
  initialMessage,
  className,
  style,
  surface,
  workspaceId,
}: AskPaceButtonProps) {
  const { openChat } = usePace();
  return (
    <Button
      variant="primary-gradient"
      onClick={() => {
        posthog.capture("dashboard_ask_pace_click", {
          surface,
          workspaceId,
        });
        openChat(initialMessage);
      }}
      aria-label="Open Pace chat to ask a question"
      data-testid="ask-pace-button"
      className={className}
      style={style}
    >
      <span>{label}</span>
    </Button>
  );
}
