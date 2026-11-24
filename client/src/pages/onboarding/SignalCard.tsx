import type { SignalCardWire } from "@shared/onboarding-signals";

/**
 * Step-3 signal card: kit .card + a type-toned .stamp (spec 6.1).
 *
 * Visual contract (D9 + D10), re-expressed as kit stamp tones (no left rule;
 * the kit reserves border-left for .pacecard only):
 *   drift      → amber  (.stamp-caution)
 *   signal     → violet (.stamp-accent, the kit has no cyan; accent is the
 *                closest tone and stays distinct from caution/steady)
 *   head_start → green  (.stamp-steady)
 *
 * A11y rule: the type is NEVER color-only. The stamp text spells out the
 * type ("DRIFT · LINEAR", "HEAD START · STRIPE") so the tone is always a
 * redundant encoding, colorblind-safe, regardless of which stamp class renders.
 */

const TYPE_STAMP: Record<SignalCardWire["type"], string> = {
  drift: "stamp-caution",
  signal: "stamp-accent",
  head_start: "stamp-steady",
};

const TYPE_LABEL: Record<SignalCardWire["type"], string> = {
  drift: "DRIFT",
  signal: "SIGNAL",
  head_start: "HEAD START",
};

export function SignalCard({ card }: { card: SignalCardWire }) {
  // Fall back to the neutral stamp if an unexpected type arrives over the wire
  // (server may ship a new SignalCardType before the client redeploys). The
  // label below still spells the raw type, so the a11y contract holds.
  const stampClass = TYPE_STAMP[card.type] ?? "stamp-quiet";
  const typeLabel = TYPE_LABEL[card.type] ?? card.type.toUpperCase();
  const label = card.sourceLabel ? `${typeLabel} · ${card.sourceLabel.toUpperCase()}` : typeLabel;

  return (
    <div data-testid="signal-card" className="card p-3">
      <span data-testid="signal-card-type" className={`stamp ${stampClass}`}>
        {label}
      </span>
      <p className="mt-1.5 text-(--ink-2) text-(length:--step--1)">{card.prose}</p>
    </div>
  );
}
