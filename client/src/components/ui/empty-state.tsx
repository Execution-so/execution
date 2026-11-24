import { ReactNode } from "react";
import { Sparkles, LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { tokens } from "@/lib/design-tokens";

/**
 * Empty-state primitive used by every redesigned surface (Plans, Initiatives,
 * Roadmap, KR Detail, etc.). Pace-voiced copy with one primary CTA + an
 * optional secondary text link. Default illustration is a violet-glow
 * Sparkles icon - replace per-surface with a richer SVG when one exists.
 *
 * The layout is intentionally generous: empty states are about welcoming the
 * user into a feature, not apologizing for missing data.
 */

export type EmptyStateCTA = {
  label: string;
  /** Internal Wouter href OR an onClick handler - provide one. */
  href?: string;
  onClick?: () => void;
  /** Render as the gradient primary CTA (true) or as a quiet text link (false). */
  primary?: boolean;
};

export type EmptyStateProps = {
  title: string;
  description?: ReactNode;
  /** Lucide icon component, e.g. `ListTree`, `Compass`. Default: Sparkles. */
  icon?: LucideIcon;
  /** Override the default icon-tile illustration with a custom node. */
  illustration?: ReactNode;
  primaryCTA?: EmptyStateCTA;
  secondaryCTA?: EmptyStateCTA;
};

function CTAButton({ cta }: { cta: EmptyStateCTA }) {
  const isPrimary = cta.primary ?? false;
  const style = isPrimary
    ? {
        background: tokens.gradient.primary,
        color: tokens.bg.canvas,
        border: "none",
        padding: "10px 18px",
        borderRadius: 10,
        fontSize: 13,
        fontWeight: 600,
        cursor: "pointer",
        boxShadow: tokens.gradient.primaryShadow,
      }
    : {
        background: "transparent",
        color: tokens.fg[3],
        border: "none",
        padding: "8px 14px",
        fontSize: 13,
        fontWeight: 500,
        cursor: "pointer",
        textDecoration: "underline",
        textDecorationColor: tokens.fg.muted,
        textUnderlineOffset: 4,
      };
  const dataAttrs = {
    "data-testid": isPrimary ? "empty-state-primary-cta" : "empty-state-secondary-cta",
  } as const;

  if (cta.href) {
    return (
      <Link href={cta.href}>
        <span {...dataAttrs} role="button" style={style}>
          {cta.label}
        </span>
      </Link>
    );
  }
  return (
    <button type="button" {...dataAttrs} onClick={cta.onClick} style={style}>
      {cta.label}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  icon: IconCmp = Sparkles,
  illustration,
  primaryCTA,
  secondaryCTA,
}: EmptyStateProps) {
  return (
    <div
      data-testid="empty-state"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "48px 24px",
        gap: 12,
      }}
    >
      {illustration ?? (
        <div
          aria-hidden
          style={{
            width: 56,
            height: 56,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 14,
            background: `${tokens.accent.violet}1A`,
            border: `1px solid ${tokens.border.default}`,
            boxShadow: `0 0 24px -8px ${tokens.accent.violet}80`,
          }}
        >
          <IconCmp size={26} color={tokens.accent.violetLight} />
        </div>
      )}
      <h3
        style={{
          font: '600 18px/1.3 Inter, system-ui, sans-serif',
          color: tokens.fg[1],
          margin: 0,
          maxWidth: 480,
        }}
      >
        {title}
      </h3>
      {description && (
        <p
          style={{
            font: '400 14px/1.55 Inter, system-ui, sans-serif',
            color: tokens.fg[4],
            margin: 0,
            maxWidth: 520,
          }}
        >
          {description}
        </p>
      )}
      {(primaryCTA || secondaryCTA) && (
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            marginTop: 8,
          }}
        >
          {primaryCTA && <CTAButton cta={{ ...primaryCTA, primary: true }} />}
          {secondaryCTA && <CTAButton cta={secondaryCTA} />}
        </div>
      )}
    </div>
  );
}
