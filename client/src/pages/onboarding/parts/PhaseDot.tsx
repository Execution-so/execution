import { tokens } from "@/lib/design-tokens";

export type PhaseStatus = "done" | "active" | "pending";

interface PhaseDotProps {
  status: PhaseStatus;
  label: string;
  idx: number;
  total: number;
}

export function PhaseDot({ status, label, idx, total }: PhaseDotProps) {
  const isActive = status === "active";
  const isDone = status === "done";
  const color = isDone ? tokens.status.success : isActive ? tokens.accent.violetLight : tokens.border.strong;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, position: "relative", flex: 1 }}>
      {idx < total - 1 && (
        <div
          style={{
            position: "absolute",
            top: 7,
            left: "calc(50% + 9px)",
            right: "calc(-50% + 9px)",
            height: 1,
            background: isDone ? `linear-gradient(90deg,${tokens.status.success},${tokens.status.success}33)` : tokens.border.subtle,
          }}
        />
      )}
      <div
        style={{
          width: 14,
          height: 14,
          borderRadius: "50%",
          background: isActive ? `${tokens.accent.violet}2E` : "transparent",
          border: `1.5px solid ${color}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: isActive ? `0 0 0 4px ${tokens.accent.violet}2E, 0 0 14px ${tokens.accent.violet}99` : "none",
          position: "relative",
          zIndex: 1,
          animation: isActive ? "phasePulse 1.6s ease-in-out infinite" : "none",
        }}
      >
        {isDone && (
          <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke={tokens.status.success} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
        {isActive && <div style={{ width: 5, height: 5, borderRadius: "50%", background: tokens.accent.violetLight }} />}
      </div>
      <div
        style={{
          font: '500 10.5px/1.2 "JetBrains Mono"',
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: isActive ? tokens.accent.violet : tokens.fg.muted,
          textAlign: "center",
          maxWidth: 90,
        }}
      >
        {label}
      </div>
    </div>
  );
}
