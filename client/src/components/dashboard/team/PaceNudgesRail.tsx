import { useEffect, useRef, type CSSProperties } from "react";
import { toast } from "sonner";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { RailHeader } from "@/components/dashboard/shared/RailHeader";
import { usePaceNudges, type PaceNudge } from "@/hooks/use-pace-nudges";

/**
 * PaceNudgesRail - right-rail "Pace nudges" composite on the Team dashboard.
 * Surfaces open drift findings as terse one-line nudges so the user can
 * triage what Pace is watching without leaving the dashboard.
 *
 * Ported from
 * `get-velocity-v2-newdashboardscreens/project/app-pages/PageTeamDashboard.jsx:704-734`.
 *
 * Data source: `usePaceNudges({ workspaceId, teamId, userId })` (Task 20),
 * which reads from `GET /api/workspaces/:id/dashboard/pace-nudges`. NOT the
 * narrative SSE stream - drift findings are independent of pace narrative.
 *
 * Error contract (per plan §"Per-component error state contract"): on query
 * failure we show a Sonner toast with retry copy that calls `refetch()` and
 * render the empty-state copy in the card with an inline "Retry" button.
 *
 * Empty: `No nudges yet - Pace will surface findings as your drift signals fire.`
 */

type NudgesQueryResult = ReturnType<typeof usePaceNudges>;

export interface PaceNudgesRailProps {
  workspaceId: string;
  teamId?: string;
  userId?: string;
  /** Override the hook result - used by tests to skip MSW setup. */
  nudgesOverride?: NudgesQueryResult;
  className?: string;
  /**
   * "card" (default) renders the boxed surface, unchanged. "none" drops the
   * box for placement in a `.railblk` list (Team dashboard, rebrand phase 3
   * T17). The header stays, since each railblk is its own labeled block.
   */
  frame?: "card" | "none";
}

const NUDGE_DOT: Record<PaceNudge["severity"], string> = {
  red: tokens.status.errorLight,
  amber: tokens.status.warningLight,
  violet: tokens.accent.violetLight,
};

const EMPTY_COPY =
  "No nudges yet - Pace will surface findings as your drift signals fire.";

const ERROR_TOAST_COPY = "Couldn't load Pace nudges. Tap to retry.";

export function PaceNudgesRail({
  workspaceId,
  teamId,
  userId,
  nudgesOverride,
  className,
  frame = "card",
}: PaceNudgesRailProps) {
  const density = useDensity();
  const boxed = frame !== "none";
  const liveQuery = usePaceNudges({ workspaceId, teamId, userId });
  const query = nudgesOverride ?? liveQuery;

  const { data, isError, isLoading, refetch } = query;
  const errorToastFiredRef = useRef(false);

  // Per plan error contract: surface a Sonner toast on query error, once per
  // error episode. Tapping the toast triggers refetch.
  useEffect(() => {
    if (isError && !errorToastFiredRef.current) {
      errorToastFiredRef.current = true;
      toast.error(ERROR_TOAST_COPY, {
        action: { label: "Retry", onClick: () => refetch() },
      });
    }
    if (!isError) {
      errorToastFiredRef.current = false;
    }
  }, [isError, refetch]);

  const nudges = data?.nudges ?? [];

  const rowPad: CSSProperties = {
    paddingTop: density.rowPadY,
    paddingBottom: density.rowPadY,
    paddingLeft: 14,
    paddingRight: 14,
  };

  const showEmpty =
    !isError && nudges.length === 0; // loading-with-no-data falls into empty per spec
  const showError = isError;
  const showList = !isError && nudges.length > 0;

  return (
    <section
      data-testid="pace-nudges-rail"
      className={className}
      aria-label="Pace nudges"
      aria-busy={isLoading || undefined}
      style={
        boxed
          ? {
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }
          : { display: "flex", flexDirection: "column" }
      }
    >
      <RailHeader
        icon="wand-sparkles"
        title="Pace nudges"
        count={showList ? nudges.length : undefined}
      />

      {showError && (
        <div
          data-testid="pace-nudges-rail-error"
          style={{
            ...rowPad,
            paddingTop: 20,
            paddingBottom: 20,
            color: tokens.fg[4],
            font: `400 12.5px/1.5 ${tokens.font.sans}`,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span>{EMPTY_COPY}</span>
          <button
            type="button"
            data-testid="pace-nudges-rail-retry"
            onClick={() => refetch()}
            style={{
              background: tokens.monoTag.violet.bg,
              border: `1px solid ${tokens.monoTag.violet.border}`,
              borderRadius: 6,
              padding: "4px 10px",
              font: `500 11px/1 ${tokens.font.sans}`,
              color: tokens.accent.violetLight,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      )}

      {showEmpty && (
        <div
          data-testid="pace-nudges-rail-empty"
          style={{
            ...rowPad,
            paddingTop: 20,
            paddingBottom: 20,
            color: tokens.fg[4],
            font: `400 12.5px/1.5 ${tokens.font.sans}`,
            textAlign: "center",
          }}
        >
          {EMPTY_COPY}
        </div>
      )}

      {showList &&
        nudges.map((n, i) => (
          <div
            key={n.id}
            data-testid="pace-nudges-rail-row"
            data-severity={n.severity}
            style={{
              ...rowPad,
              display: "flex",
              alignItems: "flex-start",
              gap: 9,
              borderBottom:
                i < nudges.length - 1
                  ? `1px solid ${tokens.border.subtle}`
                  : "none",
            }}
          >
            <span
              aria-hidden="true"
              data-testid="pace-nudges-rail-dot"
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: NUDGE_DOT[n.severity],
                marginTop: 6,
                flexShrink: 0,
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  font: `400 11.5px/1.4 ${tokens.font.sans}`,
                  color: tokens.fg[3],
                }}
              >
                {n.text}
              </div>
              <div
                style={{
                  font: `400 10px/1 ${tokens.font.mono}`,
                  color: tokens.fg.muted,
                  letterSpacing: "0.04em",
                  marginTop: 4,
                }}
              >
                {n.when}
              </div>
            </div>
          </div>
        ))}
    </section>
  );
}
