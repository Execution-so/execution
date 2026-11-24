import { useId } from "react";
import { tokens } from "@/lib/design-tokens";

type PaceOrbState = "idle" | "thinking" | "success";

interface PaceOrbProps {
  size?: number;
  state?: PaceOrbState;
}

const STATUS_COLOR: Record<PaceOrbState, { color: string; glow: string }> = {
  idle:     { color: tokens.status.success, glow: `${tokens.status.success}99` },
  thinking: { color: tokens.accent.violetLight, glow: `${tokens.accent.violet}B2` },
  success:  { color: tokens.status.success, glow: `${tokens.status.success}B2` },
};

export function PaceOrb({ size = 80, state = "idle" }: PaceOrbProps) {
  const gradId = `paceOrbGrad-${useId()}`;
  const status = STATUS_COLOR[state];
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <div
        data-pace-orb-anim
        style={{
          position: "absolute",
          inset: -size * 0.25,
          borderRadius: "50%",
          background:
            `radial-gradient(circle, ${tokens.accent.violet}33 0%, ${tokens.accent.violet}0F 40%, transparent 70%)`,
          filter: "blur(8px)",
          animation: state === "thinking" ? "orbPulse 2.4s ease-in-out infinite" : "none",
        }}
      />
      <svg width={size} height={size} viewBox="0 0 100 100" style={{ position: "relative", display: "block" }}>
        <defs>
          <radialGradient id={gradId} cx="35%" cy="30%">
            <stop offset="0%" stopColor={tokens.accent.violetLight} stopOpacity="0.35" />
            <stop offset="60%" stopColor={tokens.accent.violet} stopOpacity="0.10" />
            <stop offset="100%" stopColor={tokens.bg.canvas} stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="38" fill={`url(#${gradId})`} stroke={tokens.accent.violetLight} strokeOpacity="0.55" strokeWidth="0.8" />
        {/* The wireframe sphere slowly rotates while Pace is thinking so the
            orb reads as alive (not a frozen globe). transform-box keeps the
            rotation centered on the orb; reduced-motion disables it below. */}
        <g
          data-pace-orb-anim
          style={{
            transformBox: "fill-box",
            transformOrigin: "center",
            animation: state === "thinking" ? "orbSpin 16s linear infinite" : "none",
          }}
        >
          {[0, 1, 2, 3].map((i) => (
            <ellipse key={`lo${i}`} cx="50" cy="50" rx={38 - i * 9.5} ry="38"
              fill="none" stroke={tokens.accent.violetLight} strokeOpacity={0.32 - i * 0.05} strokeWidth="0.55" />
          ))}
          {[-24, -12, 0, 12, 24].map((y, i) => (
            <ellipse key={`la${i}`} cx="50" cy={50 + y} rx="38" ry={Math.max(2, 38 - Math.abs(y) * 1.3)}
              fill="none" stroke={tokens.accent.violetLight} strokeOpacity="0.22" strokeWidth="0.5" />
          ))}
          {[[50, 12], [80, 40], [28, 62], [68, 78], [20, 38]].map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r="0.9" fill={tokens.accent.violetLight} opacity="0.85" />
          ))}
        </g>
      </svg>
      <div
        data-testid="pace-orb-status"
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
          <svg width={size * 0.13} height={size * 0.13} viewBox="0 0 24 24" fill="none" stroke={tokens.bg.canvas} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </div>
      <style>{`
        @keyframes orbPulse { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:0.6; transform:scale(1.08); } }
        @keyframes orbSpin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { [data-pace-orb-anim] { animation: none !important; } }
      `}</style>
    </div>
  );
}
