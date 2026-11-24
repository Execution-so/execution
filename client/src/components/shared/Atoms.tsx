import type {
  CSSProperties,
  ReactNode,
  ButtonHTMLAttributes,
  AnchorHTMLAttributes,
  HTMLAttributes,
} from "react";
import { tokens } from "@/lib/design-tokens";

type IconColor = "violet" | "gray" | "muted" | "white" | "amber" | "red" | "green";

const ICON_FILTERS: Record<IconColor, string> = {
  violet: "brightness(0) saturate(100%) invert(62%) sepia(42%) saturate(4121%) hue-rotate(232deg) brightness(101%) contrast(97%)",
  gray: "brightness(0) saturate(100%) invert(82%) sepia(11%) saturate(316%) hue-rotate(192deg) brightness(93%) contrast(85%)",
  muted: "brightness(0) saturate(100%) invert(55%) sepia(5%) saturate(500%) hue-rotate(192deg) brightness(92%) contrast(85%)",
  white: "brightness(0) invert(1)",
  amber: "brightness(0) saturate(100%) invert(70%) sepia(80%) saturate(900%) hue-rotate(2deg) brightness(100%) contrast(95%)",
  red: "brightness(0) saturate(100%) invert(54%) sepia(90%) saturate(1200%) hue-rotate(330deg) brightness(100%) contrast(95%)",
  green: "brightness(0) saturate(100%) invert(64%) sepia(80%) saturate(420%) hue-rotate(115deg) brightness(95%) contrast(90%)",
};

export type IconProps = {
  name: string;
  size?: number;
  color?: IconColor;
  style?: CSSProperties;
};

export const Icon = ({ name, size = 16, color, style = {} }: IconProps) => {
  const filter = color ? ICON_FILTERS[color] : ICON_FILTERS.gray;
  return (
    <img
      src={`/landing-v3/icons/${name}.svg`}
      width={size}
      height={size}
      style={{ display: "inline-block", verticalAlign: "middle", filter, ...style }}
      alt=""
    />
  );
};

type ButtonVariant = "primary" | "primary-gradient" | "secondary" | "ghost" | "outline";
type ButtonSize = "sm" | "md" | "lg";

type ButtonCommonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: string;
  iconRight?: string;
  children?: ReactNode;
};

export type ButtonProps =
  | (ButtonHTMLAttributes<HTMLButtonElement> & ButtonCommonProps & { href?: undefined })
  | (AnchorHTMLAttributes<HTMLAnchorElement> & ButtonCommonProps & { href: string });

const BUTTON_SIZES: Record<ButtonSize, { padding: string; fontSize: number; h: number }> = {
  sm: { padding: "6px 11px", fontSize: 12, h: 28 },
  md: { padding: "9px 16px", fontSize: 13, h: 36 },
  lg: { padding: "12px 22px", fontSize: 14, h: 44 },
};

const BUTTON_VARIANTS: Record<ButtonVariant, CSSProperties> = {
  primary: {
    background: tokens.accent.violet,
    color: tokens.bg.canvas,
    border: `1px solid ${tokens.accent.violetLight}`,
    boxShadow:
      `0 0 0 1px ${tokens.accent.violet}66, 0 8px 24px -8px ${tokens.accent.violet}99`,
  },
  "primary-gradient": {
    background: tokens.gradient.paceCta,
    color: tokens.bg.canvas,
    border: `1px solid ${tokens.accent.violet}80`,
    boxShadow:
      `0 10px 28px -10px ${tokens.accent.violet}B2`,
  },
  secondary: {
    background: tokens.bg.elevated,
    color: tokens.fg[1],
    border: `1px solid ${tokens.border.strong}`,
  },
  ghost: { background: "transparent", color: tokens.fg[3], border: "1px solid transparent" },
  outline: { background: "transparent", color: tokens.fg[1], border: `1px solid ${tokens.border.strong}` },
};

export const Button = (props: ButtonProps) => {
  const { variant = "primary", size = "md", children, icon, iconRight, style } = props;
  const s = BUTTON_SIZES[size];
  const v = BUTTON_VARIANTS[variant];
  const iconColor: IconColor =
    variant === "primary" || variant === "primary-gradient" ? "white" : "gray";
  const sharedStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    fontFamily: "Inter",
    fontWeight: 600,
    cursor: "pointer",
    textDecoration: "none",
    transition: "background 120ms, border-color 120ms, transform 120ms",
    padding: s.padding,
    fontSize: s.fontSize,
    height: s.h,
    lineHeight: 1,
    ...v,
    ...style,
  };
  const inner = (
    <>
      {icon && <Icon name={icon} size={14} color={iconColor} />}
      {children}
      {iconRight && <Icon name={iconRight} size={14} color={iconColor} />}
    </>
  );

  if (props.href !== undefined) {
    const { variant: _v, size: _s, children: _c, icon: _i, iconRight: _ir, style: _st, ...anchorRest } = props;
    void _v; void _s; void _c; void _i; void _ir; void _st;
    return (
      <a {...anchorRest} style={sharedStyle}>
        {inner}
      </a>
    );
  }

  const { variant: _v, size: _s, children: _c, icon: _i, iconRight: _ir, style: _st, ...buttonRest } = props;
  void _v; void _s; void _c; void _i; void _ir; void _st;
  return (
    <button {...buttonRest} style={sharedStyle}>
      {inner}
    </button>
  );
};

export type PillTone = "violet" | "red" | "amber" | "green" | "neutral";

// Tone-specific shades (lighter fg, transparent bg/border) live here rather
// than in design-tokens.ts since they're component-internal - see
// design-tokens.ts header comment.
const PILL_TONES: Record<PillTone, { bg: string; br: string; fg: string; dot: string }> = {
  violet: { bg: tokens.status.tonalBg.violet, br: tokens.status.tonalBorder.violet, fg: tokens.accent.violetLight, dot: tokens.accent.violetLight },
  red: { bg: tokens.status.tonalBg.red, br: tokens.status.tonalBorder.red, fg: tokens.status.errorLight, dot: tokens.status.errorLight },
  amber: { bg: tokens.status.tonalBg.amber, br: tokens.status.tonalBorder.amber, fg: tokens.status.warningLight, dot: tokens.status.warningLight },
  green: { bg: tokens.status.tonalBg.green, br: tokens.status.tonalBorder.green, fg: tokens.status.successLight, dot: tokens.status.successLight },
  neutral: { bg: tokens.bg.subtle, br: tokens.border.default, fg: tokens.fg[3], dot: tokens.fg[4] },
};

export type PillProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: PillTone;
  dot?: boolean;
  children?: ReactNode;
};

export const Pill = ({ children, tone = "violet", dot = true, style, ...rest }: PillProps) => {
  const t = PILL_TONES[tone];
  return (
    <span
      {...rest}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 7,
        padding: "5px 12px",
        borderRadius: 4,
        background: t.bg,
        border: `1px solid ${t.br}`,
        color: t.fg,
        font: '500 10px/1 "JetBrains Mono", ui-monospace, Menlo, monospace',
        letterSpacing: ".11em",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {dot && <span style={{ width: 5, height: 5, borderRadius: 999, background: t.dot }} />}
      {children}
    </span>
  );
};

export type MonoTagProps = HTMLAttributes<HTMLSpanElement> & {
  children?: ReactNode;
  color?: string;
  style?: CSSProperties;
};

export const MonoTag = ({ children, color = tokens.accent.violetLight, style = {}, ...rest }: MonoTagProps) => (
  <span
    {...rest}
    style={{
      borderRadius: 4,
      font: '500 10px/1 "JetBrains Mono", ui-monospace, Menlo, monospace',
      color,
      letterSpacing: ".11em",
      textTransform: "uppercase",
      ...style,
    }}
  >
    {children}
  </span>
);

export const SectionLabel = ({ children }: { children?: ReactNode }) => (
  <div style={{ display: "inline-flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
    <span
      style={{
        width: 6,
        height: 6,
        borderRadius: 2,
        background: tokens.accent.violet,
        boxShadow: `0 0 10px ${tokens.accent.violet}`,
      }}
    />
    <span
      style={{
        font: '600 12px/1 "JetBrains Mono", monospace',
        letterSpacing: "0.08em",
        color: tokens.accent.violetLight,
        textTransform: "uppercase",
      }}
    >
      {children}
    </span>
  </div>
);

export type CardProps = {
  children?: ReactNode;
  style?: CSSProperties;
};

export const Card = ({ children, style = {} }: CardProps) => (
  <div
    style={{
      background: tokens.bg.surface,
      border: `1px solid ${tokens.border.default}`,
      borderRadius: 14,
      overflow: "hidden",
      ...style,
    }}
  >
    {children}
  </div>
);

type CrosshairCorner = "left" | "right" | "top" | "bottom";

export type CrosshairProps = {
  x: CrosshairCorner;
  y: CrosshairCorner;
  size?: number;
  color?: string;
};

export const Crosshair = ({ x, y, size = 14, color = tokens.border.strong }: CrosshairProps) => (
  <div
    style={{
      position: "absolute",
      [x]: -size / 2,
      [y]: -size / 2,
      width: size,
      height: size,
      pointerEvents: "none",
    }}
  >
    <div style={{ position: "absolute", left: size / 2 - 0.5, top: 0, bottom: 0, width: 1, background: color }} />
    <div style={{ position: "absolute", top: size / 2 - 0.5, left: 0, right: 0, height: 1, background: color }} />
  </div>
);

// Mono-uppercase rail label (matches the right-rail style in PageKrDetail).
//
// Renders as <h3> by default so screen readers announce rail sections (KR
// Alignment / Linked Work / People / Settings) as headings - the previous
// <div> rendering left rail cards with no heading structure. Pass `as="h2"`
// for surfaces where the rail label is a top-level section.
export function RailLabel({
  children,
  as: Component = "h3",
}: {
  children: ReactNode;
  as?: "h2" | "h3" | "h4";
}) {
  return (
    <Component
      style={{
        font: '600 10.5px/1 "JetBrains Mono", ui-monospace, Menlo, monospace',
        letterSpacing: "0.12em",
        color: tokens.fg.muted,
        textTransform: "uppercase",
        // Reset user-agent heading margin so the visual layout is unchanged.
        margin: "0 0 10px 0",
      }}
    >
      {children}
    </Component>
  );
}

// Pace orb - wireframe globe with violet glow + status indicator.
// Ported from the v2 onboarding design package (PaceOrb.jsx).
//
// states:
//   idle - green status dot, no animation
//   thinking - violet status dot, halo pulse (paused under prefers-reduced-motion)
//   success - green status dot with check icon
export type PaceOrbState = "idle" | "thinking" | "success";

export type PaceOrbProps = {
  size?: number;
  state?: PaceOrbState;
  className?: string;
};

const PACE_ORB_STATE_COLORS: Record<PaceOrbState, { color: string; glow: string }> = {
  idle: { color: tokens.status.success, glow: `${tokens.status.success}99` },
  thinking: { color: tokens.accent.violetLight, glow: `${tokens.accent.violet}B2` },
  success: { color: tokens.status.success, glow: `${tokens.status.success}B2` },
};

export function PaceOrb({ size = 80, state = "idle", className }: PaceOrbProps) {
  const status = PACE_ORB_STATE_COLORS[state];
  const isThinking = state === "thinking";
  return (
    <div
      className={className}
      style={{ position: "relative", width: size, height: size }}
    >
      {/* outer halo */}
      <div
        data-pace-orb-thinking={isThinking ? "true" : undefined}
        style={{
          position: "absolute",
          inset: -size * 0.25,
          borderRadius: "50%",
          background:
            `radial-gradient(circle, ${tokens.accent.violet}33 0%, ${tokens.accent.violet}0F 40%, transparent 70%)`,
          filter: "blur(8px)",
          animation: isThinking ? "pace-orb-pulse 2.4s ease-in-out infinite" : "none",
        }}
      />
      {/* wireframe globe */}
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        style={{ position: "relative", display: "block" }}
      >
        <defs>
          <radialGradient id="pace-orb-grad" cx="35%" cy="30%">
            <stop offset="0%" stopColor={tokens.accent.violetLight} stopOpacity="0.35" />
            <stop offset="60%" stopColor={tokens.accent.violet} stopOpacity="0.10" />
            <stop offset="100%" stopColor={tokens.bg.canvas} stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle
          cx="50"
          cy="50"
          r="38"
          fill="url(#pace-orb-grad)"
          stroke={tokens.accent.violetLight}
          strokeOpacity="0.55"
          strokeWidth="0.8"
        />
        {/* longitudes */}
        {[0, 1, 2, 3].map((i) => (
          <ellipse
            key={"lo" + i}
            cx="50"
            cy="50"
            rx={38 - i * 9.5}
            ry="38"
            fill="none"
            stroke={tokens.accent.violetLight}
            strokeOpacity={0.32 - i * 0.05}
            strokeWidth="0.55"
          />
        ))}
        {/* latitudes */}
        {[-24, -12, 0, 12, 24].map((y, i) => (
          <ellipse
            key={"la" + i}
            cx="50"
            cy={50 + y}
            rx="38"
            ry={Math.max(2, 38 - Math.abs(y) * 1.3)}
            fill="none"
            stroke={tokens.accent.violetLight}
            strokeOpacity="0.22"
            strokeWidth="0.5"
          />
        ))}
        {/* tiny nodes on intersections */}
        {[
          [50, 12],
          [80, 40],
          [28, 62],
          [68, 78],
          [20, 38],
        ].map((p, i) => (
          <circle key={i} cx={p[0]} cy={p[1]} r="0.9" fill={tokens.accent.violetLight} opacity="0.85" />
        ))}
      </svg>
      {/* status dot */}
      <div
        data-testid="pace-orb-status-dot"
        style={{
          position: "absolute",
          right: size * 0.04,
          bottom: size * 0.04,
          width: size * 0.22,
          height: size * 0.22,
          borderRadius: "50%",
          background: status.color,
          boxShadow: `0 0 ${size * 0.18}px ${status.glow}, 0 0 0 ${size * 0.04}px ${tokens.bg.canvas}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {state === "success" && (
          <svg
            width={size * 0.13}
            height={size * 0.13}
            viewBox="0 0 24 24"
            fill="none"
            stroke={tokens.bg.canvas}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </div>
      <style>{`
        @keyframes pace-orb-pulse { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:0.6; transform:scale(1.08); } }
        @media (prefers-reduced-motion: reduce) {
          [data-pace-orb-thinking] { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
