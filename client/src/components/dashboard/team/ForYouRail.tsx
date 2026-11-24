import type { CSSProperties } from "react";
import {
  AlertTriangle,
  Sparkles,
  MessageSquare,
  Clock,
  Flag,
  Target,
  type LucideIcon,
} from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { RailHeader } from "@/components/dashboard/shared/RailHeader";

/**
 * ForYouRail - right-rail "For you" composite on the Team dashboard.
 * Lists actionable suggestions personalized to the viewer (overdue items,
 * Pace nudges, comments needing reply, etc).
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageTeamDashboard.jsx`
 * (`const ForYouRail`). Pure presentational; the consumer composes the items
 * from whatever upstream sources apply (overdue KRs, nudges, mentions, etc).
 *
 * Empty state: `Nothing for you right now.`
 *
 * Each item has a `tone` (severity dot color) and `icon` (lucide icon name)
 * so the rail can express a mix of urgency and action types in one feed.
 */

export type ForYouRailTone = "violet" | "amber" | "green" | "red";

export interface ForYouRailItem {
  id: string;
  /** lucide-react icon name (kebab case, e.g. "alert-triangle"). */
  icon: string;
  title: string;
  sub: string;
  tone: ForYouRailTone;
  onClick: () => void;
}

export interface ForYouRailProps {
  items: ForYouRailItem[];
  /** Optional "See all" CTA handler. When set, the header renders the link. */
  onSeeAll?: () => void;
  className?: string;
  /**
   * "card" (default) renders the boxed surface, unchanged. "none" drops the
   * box for placement in a `.railblk` list (Team dashboard, rebrand phase 3
   * T17). The header stays, since each railblk is its own labeled block.
   */
  frame?: "card" | "none";
}

const TONE_DOT: Record<ForYouRailTone, string> = {
  red: tokens.status.errorLight,
  amber: tokens.status.warningLight,
  violet: tokens.accent.violetLight,
  green: tokens.status.successLight,
};

const ICON_MAP: Record<string, LucideIcon> = {
  "alert-triangle": AlertTriangle,
  sparkles: Sparkles,
  "message-square": MessageSquare,
  clock: Clock,
  flag: Flag,
  target: Target,
};

const EMPTY_COPY = "Nothing for you right now.";

export function ForYouRail({
  items,
  onSeeAll,
  className,
  frame = "card",
}: ForYouRailProps) {
  const density = useDensity();
  const boxed = frame !== "none";

  const rowPad: CSSProperties = {
    paddingTop: density.rowPadY,
    paddingBottom: density.rowPadY,
    paddingLeft: 14,
    paddingRight: 14,
  };

  return (
    <section
      data-testid="for-you-rail"
      className={className}
      aria-label="For you"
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
        icon="sparkles"
        title="For you"
        count={items.length}
        ctaLabel={onSeeAll ? "See all" : undefined}
        onCtaClick={onSeeAll}
      />

      {items.length === 0 ? (
        <div
          data-testid="for-you-rail-empty"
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
      ) : (
        items.map((it, i) => {
          const IconCmp = ICON_MAP[it.icon];
          const dot = TONE_DOT[it.tone];
          return (
            <button
              key={it.id}
              type="button"
              data-testid="for-you-rail-row"
              data-tone={it.tone}
              onClick={it.onClick}
              style={{
                ...rowPad,
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                background: "transparent",
                border: "none",
                textAlign: "left",
                cursor: "pointer",
                width: "100%",
                borderBottom:
                  i < items.length - 1
                    ? `1px solid ${tokens.border.subtle}`
                    : "none",
              }}
            >
              <span
                aria-hidden="true"
                data-testid="for-you-rail-dot"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: dot,
                  marginTop: 6,
                  flexShrink: 0,
                  boxShadow: `0 0 5px ${dot}`,
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    marginBottom: 3,
                  }}
                >
                  {IconCmp && (
                    <IconCmp
                      size={11}
                      color={tokens.fg.muted}
                      aria-hidden="true"
                    />
                  )}
                  <span
                    style={{
                      font: `500 11.5px/1.35 ${tokens.font.sans}`,
                      color: tokens.fg[2],
                    }}
                  >
                    {it.title}
                  </span>
                </div>
                <div
                  style={{
                    font: `400 10px/1 ${tokens.font.mono}`,
                    color: tokens.fg.muted,
                    letterSpacing: "0.04em",
                    textTransform: "uppercase",
                  }}
                >
                  {it.sub}
                </div>
              </div>
            </button>
          );
        })
      )}
    </section>
  );
}
