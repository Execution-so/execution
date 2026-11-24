import { useState } from "react";
import posthog from "posthog-js";
import { Button } from "@/components/shared/Atoms";

/**
 * Action chip - primary / secondary CTA used inside Pace narrative cards.
 *
 * - `primary` variant uses the gradient Pace CTA (violet→pink).
 * - `secondary` variant is a ghost button for low-emphasis actions like
 *   "Snooze" or "Dismiss".
 *
 * When `agentActionId` is set, the chip is a proposed agent action - render
 * a leading ✦ glyph as a visual hint that this requires explicit user
 * confirmation before Pace executes side effects (Jira/Linear/Slack).
 *
 * Loading state appends "…" to the verb and disables clicks. If the
 * `onAction` handler returns a Promise we drive the loading state
 * internally; consumers can still pass an explicit `loading` prop if they
 * own the state (e.g. when the click maps to a React Query mutation).
 */

export type ActionChipProps = {
  variant: "primary" | "secondary";
  verb: string;
  onAction: () => void | Promise<void>;
  /** Externally controlled loading state. If omitted, the chip tracks its
   *  own loading state from `onAction`'s returned Promise. */
  loading?: boolean;
  /** When present, render a leading ✦ glyph; signals "Pace agent action". */
  agentActionId?: string;
  disabled?: boolean;
  className?: string;
  /** Source surface for telemetry. */
  surface?: "momentum" | "team";
  /** Workspace id for telemetry. */
  workspaceId?: string;
};

export function ActionChip({
  variant,
  verb,
  onAction,
  loading: loadingProp,
  agentActionId,
  disabled,
  className,
  surface,
  workspaceId,
}: ActionChipProps) {
  // Internal pending state only used when the caller doesn't pass `loading`.
  const [pending, setPending] = useState(false);
  const loading = loadingProp ?? pending;

  const handleClick = async () => {
    if (loading || disabled) return;
    posthog.capture("dashboard_action_chip_executed", {
      verb,
      agentActionId,
      surface,
      workspaceId,
    });
    const result = onAction();
    if (result instanceof Promise) {
      // Only flip internal state if we own it. Otherwise the consumer's
      // `loading` prop is the source of truth.
      if (loadingProp === undefined) {
        setPending(true);
        try {
          await result;
        } finally {
          setPending(false);
        }
      } else {
        await result;
      }
    }
  };

  return (
    <Button
      variant={variant === "primary" ? "primary-gradient" : "ghost"}
      size="sm"
      onClick={handleClick}
      disabled={loading || disabled}
      className={className}
      data-testid="action-chip"
      data-variant={variant}
      data-loading={loading ? "1" : "0"}
      data-agent-action-id={agentActionId}
    >
      {agentActionId && (
        <span aria-hidden="true" data-testid="action-chip-agent-glyph">
          ✦
        </span>
      )}
      {loading ? `${verb}…` : verb}
    </Button>
  );
}
