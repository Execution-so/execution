import type { OnboardingDraftKR } from "@shared/onboarding";
import { tokens } from "@/lib/design-tokens";
import { formatKrAmount, unitOnEachNumber } from "@/lib/format-metric";
import { onboardingCopy } from "@/lib/copy/onboarding";
import { prettySource } from "../PulledNumbers";

interface KrDraftRowProps {
  kr: Pick<OnboardingDraftKR, "title" | "target" | "unit" | "baseline" | "baselineFrom" | "targetQuote">;
  /** Optional: rendered as an "AUTO" tag when true. Phase 2 always passes false. */
  auto?: boolean;
}

export function KrDraftRow({ kr, auto = false }: KrDraftRowProps) {
  // A baseline shows as "31 → 93 users" or "$250,000 → $1,000,000"; with none,
  // Pace's target stands alone as a proposal and the caption says there is no baseline yet.
  const target = formatKrAmount(kr.target, kr.unit);
  const valueLabel =
    kr.baseline == null
      ? target
      : `${formatKrAmount(kr.baseline, unitOnEachNumber(kr.unit) ? kr.unit : null)} → ${target}`;
  const caption =
    kr.baseline == null
      ? onboardingCopy.success.noBaseline
      : kr.baselineFrom
        ? onboardingCopy.success.baselineRead(prettySource(kr.baselineFrom))
        : null;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 0",
        borderTop: `1px solid ${tokens.border.subtle}`,
        font: "400 12.5px/1.4 var(--sans)",
      }}
      data-testid="kr-draft-row"
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={tokens.status.success} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }} aria-hidden="true">
        <path d="M3 3v18h18" />
        <path d="M7 14l4-4 4 4 5-5" />
      </svg>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", color: tokens.fg[2], overflowWrap: "anywhere" }}>
          {kr.title}
        </span>
        {kr.targetQuote ? <details className="caption"><summary>Your target</summary><span className="break-words">“{kr.targetQuote}”</span></details> : <span className="caption block">Pace suggestion</span>}
        {caption && <span className="caption block">{caption}</span>}
      </span>
      <span style={{ font: '500 11px/1 var(--mono)', color: tokens.fg.muted, flexShrink: 0 }}>
        {valueLabel}
      </span>
      {auto && (
        <span
          style={{
            font: '500 9px/1 var(--mono)',
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: tokens.accent.violetLight,
            padding: "3px 6px",
            borderRadius: 4,
            background: `${tokens.accent.violet}1A`,
            border: `1px solid ${tokens.accent.violet}40`,
            flexShrink: 0,
          }}
        >
          auto
        </span>
      )}
    </div>
  );
}
