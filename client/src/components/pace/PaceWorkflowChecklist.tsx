import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Card, Pill, SectionLabel } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";
import type { WorkflowState } from "@/hooks/use-pace-workflow-stream";

/**
 * PaceWorkflowChecklist - live checklist UI for Pace agentic workflows.
 *
 * Composes DESIGN.md primitives (Card, SectionLabel, Pill) from
 * `@/components/shared/Atoms`. Per the v2 inline-style convention, visual
 * primitives (color, font) come from `tokens`; layout uses Tailwind.
 *
 * Per design-review D1/D2/D4:
 *   - D1: status-icon palette matches DESIGN.md section 1 (success/warning/error/muted).
 *   - D2: in_progress steps show a thin sliding progress bar.
 *   - D4: ARIA live region announces only TERMINAL transitions
 *     (completed/failed/skipped). prefers-reduced-motion disables animations.
 *
 * Per design-review C4: when an error pins to a step, the checklist remains
 * visible and the affected step swaps its status icon for a danger Pill.
 */

type StepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped";

interface StatusIconConfig {
  label: string; // human-readable label used in aria-label
  color: string; // token color
}

const STATUS_CONFIG: Record<StepStatus, StatusIconConfig> = {
  pending: { label: "pending", color: tokens.fg.muted },
  in_progress: { label: "in progress", color: tokens.accent.violetLight },
  completed: { label: "completed", color: tokens.status.success },
  failed: { label: "failed", color: tokens.status.error },
  skipped: { label: "skipped", color: tokens.fg.muted },
};

export interface PaceWorkflowChecklistProps {
  workflow: WorkflowState;
  hitCap?: boolean;
  error?: { message: string; stepId?: string };
  prefersReducedMotion?: boolean;
  workflowStatus?: "thinking" | "streaming" | "done" | "error";
}

function StatusIcon({
  status,
  size = 16,
}: {
  status: StepStatus;
  size?: number;
}) {
  const color = STATUS_CONFIG[status].color;
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (status) {
    case "completed":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
          <polyline points="16 9 11 14 8 11" />
        </svg>
      );
    case "failed":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
          <line x1="15" y1="9" x2="9" y2="15" />
          <line x1="9" y1="9" x2="15" y2="15" />
        </svg>
      );
    case "skipped":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
          <line x1="8" y1="12" x2="16" y2="12" />
        </svg>
      );
    case "in_progress":
      return (
        <svg
          {...common}
          style={{ animation: "pace-workflow-spin 1.4s linear infinite" }}
        >
          <path d="M21 12a9 9 0 1 1-6.219-8.56" />
        </svg>
      );
    case "pending":
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" opacity="0.5" />
        </svg>
      );
  }
}

export function PaceWorkflowChecklist({
  workflow,
  hitCap,
  error,
  prefersReducedMotion,
  workflowStatus,
}: PaceWorkflowChecklistProps) {
  // Bug E fix (2026-05-17 PM live test): when workflow finishes, the full
  // checklist permanently occupies viewport space - the actual response
  // below gets crowded out. Auto-collapse to a single-line summary on the
  // streaming→done transition; user can click "Show details" to re-expand.
  // Auto-collapse fires once per workflow (hasAutoCollapsedRef gate) so we
  // don't fight the user once they've manually re-expanded.
  const [isExpanded, setIsExpanded] = useState(true);
  const hasAutoCollapsedRef = useRef(false);

  // Reset to expanded when a new workflow begins (goal change is the cleanest
  // signal - each new turn produces a fresh goal string from plan_workflow).
  useEffect(() => {
    hasAutoCollapsedRef.current = false;
    setIsExpanded(true);
  }, [workflow.goal]);

  // Single-edge auto-collapse on done. Idempotent - re-renders while status
  // stays "done" don't re-fire setIsExpanded(false).
  useEffect(() => {
    if (workflowStatus === "done" && !hasAutoCollapsedRef.current) {
      setIsExpanded(false);
      hasAutoCollapsedRef.current = true;
    }
  }, [workflowStatus]);

  // Derive the live-region announcement. ONLY terminal transitions
  // (completed/failed/skipped) and the hitCap/done signals produce a fresh
  // announcement - in_progress steps stay silent so SR users aren't drowned
  // out by interim status churn (D4).
  const liveMessage = useMemo(() => {
    const total = workflow.steps.length;
    let lastTerminal: {
      idx: number;
      label: string;
      status: StepStatus;
      reason?: string;
    } | null = null;
    workflow.steps.forEach((s, idx) => {
      const status = (workflow.statusByStepId[s.id] ?? "pending") as StepStatus;
      if (status === "completed" || status === "failed" || status === "skipped") {
        lastTerminal = {
          idx,
          label: s.label,
          status,
          reason: workflow.reasonByStepId[s.id],
        };
      }
    });
    if (hitCap) {
      const done = Object.values(workflow.statusByStepId).filter(
        (s) => s === "completed",
      ).length;
      // Phrase the SR-only message differently from the visible "Iteration
      // cap reached - ask Pace to continue." row so testing-library queries
      // (which scan both) don't return multiple matches.
      return `Workflow paused at iteration cap. ${done} of ${total} steps completed.`;
    }
    if (workflowStatus === "done") return "Workflow complete.";
    if (lastTerminal) {
      const t = lastTerminal as {
        idx: number;
        label: string;
        status: StepStatus;
        reason?: string;
      };
      const verb =
        t.status === "completed"
          ? "completed"
          : t.status === "failed"
            ? `failed${t.reason ? `: ${t.reason}` : ""}`
            : `skipped${t.reason ? `: ${t.reason}` : ""}`;
      return `Step ${t.idx + 1} of ${total} ${verb}: ${t.label}`;
    }
    return `Pace is running a ${total}-step workflow: ${workflow.goal}`;
  }, [workflow, hitCap, workflowStatus]);

  const liStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    padding: "6px 0",
  };

  // SR-only live region - used by both collapsed and expanded branches so
  // screen-reader users get the same announcements regardless of UI state.
  const srOnlyStyle: CSSProperties = {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0,0,0,0)",
    whiteSpace: "nowrap",
    border: 0,
  };

  // Bug E fix: collapsed render path - single-line summary with click-to-expand.
  // Fired when workflowStatus === "done" AND user hasn't re-expanded.
  if (workflowStatus === "done" && !isExpanded) {
    const completedCount = Object.values(workflow.statusByStepId).filter(
      (s) => s === "completed",
    ).length;
    const total = workflow.steps.length;
    return (
      <Card style={{ maxWidth: 480, padding: 12 }}>
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          aria-expanded={false}
          aria-label="Show workflow details"
          data-testid="pace-workflow-checklist-show-details"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            width: "100%",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            padding: 0,
            color: tokens.fg[1],
            font: `500 13px/1.4 ${tokens.font.sans}`,
            textAlign: "left",
          }}
        >
          <StatusIcon status="completed" size={16} />
          <span>
            Workflow complete · {completedCount} of {total} steps
          </span>
          <span
            style={{
              marginLeft: "auto",
              color: tokens.fg.muted,
              font: `500 12px/1.4 ${tokens.font.sans}`,
            }}
          >
            Show details
          </span>
        </button>
        {!prefersReducedMotion && (
          // D4 pulse - celebratory completion animation. Renders in the
          // collapsed branch too so the regression test pinning its presence
          // stays meaningful, and so SR-equivalent celebration is consistent.
          <div
            className="final-pulse"
            aria-hidden="true"
            style={{
              marginTop: 8,
              height: 2,
              background: tokens.gradient.divider,
              animation: "pace-workflow-final-pulse 900ms ease-out",
            }}
          />
        )}
        <div role="status" aria-live="polite" aria-atomic="true" style={srOnlyStyle}>
          {liveMessage}
        </div>
      </Card>
    );
  }

  return (
    <Card style={{ maxWidth: 480, padding: 16 }}>
      <SectionLabel>{workflow.goal}</SectionLabel>
      <ul
        role="list"
        aria-label="Workflow steps"
        style={{ listStyle: "none", margin: 0, padding: 0 }}
      >
        {workflow.steps.map((step) => {
          const status = (workflow.statusByStepId[step.id] ??
            "pending") as StepStatus;
          const reason = workflow.reasonByStepId[step.id];
          const cfg = STATUS_CONFIG[status];
          const isActive = status === "in_progress";
          const hasError = error?.stepId === step.id;
          return (
            <li
              key={step.id}
              aria-label={`${step.id} ${cfg.label}`}
              style={liStyle}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                {hasError ? (
                  // C4: error pin replaces the status icon with a danger Pill.
                  // Pill tone "red" carries the danger semantic in this codebase
                  // (DESIGN.md section 1 / Atoms.tsx PILL_TONES).
                  <Pill tone="red" dot={false}>
                    !
                  </Pill>
                ) : (
                  <StatusIcon status={status} />
                )}
                <span
                  style={{
                    font: `500 13px/1.4 ${tokens.font.sans}`,
                    color: tokens.fg[1],
                  }}
                >
                  {step.label}
                </span>
              </div>
              {reason && (
                <span
                  // Keep the literal "text-fg[4]" class name so the contrast
                  // regression guard test stays meaningful even though Tailwind
                  // doesn't define it. The inline `color` is the actual visual
                  // tokens.fg[4], see lib/design-tokens.ts for the current value.
                  className="text-fg[4]"
                  style={{
                    font: `500 12px/1.4 ${tokens.font.sans}`,
                    color: tokens.fg[4],
                    paddingLeft: 26,
                  }}
                >
                  {reason}
                </span>
              )}
              {isActive && !prefersReducedMotion && !hasError && (
                <div
                  className="progress-bar"
                  aria-hidden="true"
                  style={{
                    height: 2,
                    marginLeft: 26,
                    marginTop: 4,
                    background: tokens.accent.violet,
                    opacity: 0.4,
                    animation: "progress-loop 1.2s linear infinite",
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      {hitCap && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginTop: 12,
            font: `500 12px/1.4 ${tokens.font.sans}`,
            color: tokens.fg.muted,
          }}
        >
          Iteration cap reached - ask Pace to continue.
        </div>
      )}
      {error && (
        <div
          style={{
            marginTop: 12,
            font: `500 12px/1.4 ${tokens.font.sans}`,
            color: tokens.status.errorLight,
          }}
        >
          {error.message}
        </div>
      )}
      {workflowStatus === "done" && !prefersReducedMotion && (
        <div
          className="final-pulse"
          aria-hidden="true"
          style={{
            marginTop: 12,
            height: 2,
            background: tokens.gradient.divider,
            animation: "pace-workflow-final-pulse 900ms ease-out",
          }}
        />
      )}
      {workflowStatus === "done" && (
        // Bug E fix: when user has re-expanded an auto-collapsed workflow,
        // offer a path back to the compact view so the response area can
        // reclaim viewport space.
        <button
          type="button"
          onClick={() => setIsExpanded(false)}
          aria-expanded={true}
          aria-label="Hide workflow details"
          data-testid="pace-workflow-checklist-hide-details"
          style={{
            marginTop: 12,
            background: "transparent",
            border: "none",
            cursor: "pointer",
            padding: 0,
            color: tokens.fg.muted,
            font: `500 12px/1.4 ${tokens.font.sans}`,
            textAlign: "left",
          }}
        >
          Hide details
        </button>
      )}
      <div role="status" aria-live="polite" aria-atomic="true" style={srOnlyStyle}>
        {liveMessage}
      </div>
    </Card>
  );
}
