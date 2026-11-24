import {
  Sparkles,
  WandSparkles,
  Users,
  Bot,
  AlertTriangle,
  type LucideIcon,
} from "lucide-react";
import { tokens } from "@/lib/design-tokens";

/**
 * Small section header for right-rail sections - "For you", "Pace nudges",
 * "Teammates", etc. Ported from `PageTeamDashboard.jsx` (~line 650).
 *
 * No density consumer here - RailHeader is chrome, not a list/card body.
 * (Density only applies to scrollable content.)
 */

export interface RailHeaderProps {
  /** Icon key - common rail icons are mapped below. Falls back to `Sparkles`. */
  icon: string;
  title: string;
  /** Optional pill count badge next to the title. */
  count?: number;
  /** Optional trailing CTA label. Renders a clickable button when paired with `onCtaClick`. */
  ctaLabel?: string;
  onCtaClick?: () => void;
}

const ICON_MAP: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  "wand-sparkles": WandSparkles,
  users: Users,
  bot: Bot,
  "alert-triangle": AlertTriangle,
};

export function RailHeader({ icon, title, count, ctaLabel, onCtaClick }: RailHeaderProps) {
  const Icon = ICON_MAP[icon] ?? Sparkles;
  const hasCount = typeof count === "number";

  return (
    <div
      data-testid="rail-header"
      style={{
        padding: "12px 14px",
        display: "flex",
        alignItems: "center",
        gap: 9,
        borderBottom: `1px solid ${tokens.border.subtle}`,
      }}
    >
      <Icon size={13} color={tokens.accent.violetLight} />
      <span
        style={{
          font: `600 12.5px/1 ${tokens.font.sans}`,
          color: tokens.fg[1],
        }}
      >
        {title}
      </span>
      {hasCount && (
        <span
          data-testid="rail-header-count"
          style={{
            padding: "1px 6px",
            borderRadius: 999,
            font: `600 10px/1 ${tokens.font.mono}`,
            background: tokens.monoTag.violet.bg,
            color: tokens.monoTag.violet.fg,
          }}
        >
          {count}
        </span>
      )}
      <div style={{ flex: 1 }} />
      {ctaLabel &&
        (onCtaClick ? (
          <button
            type="button"
            onClick={onCtaClick}
            data-testid="rail-header-cta"
            style={{
              background: "transparent",
              border: "none",
              padding: 0,
              font: `500 10.5px/1 ${tokens.font.sans}`,
              color: tokens.accent.violetLight,
              cursor: "pointer",
            }}
          >
            {ctaLabel}
          </button>
        ) : (
          <span
            data-testid="rail-header-cta"
            style={{
              font: `500 10.5px/1 ${tokens.font.sans}`,
              color: tokens.accent.violetLight,
            }}
          >
            {ctaLabel}
          </span>
        ))}
    </div>
  );
}
