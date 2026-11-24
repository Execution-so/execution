import { STEP_PILL_COPY } from "./stepper";
import { StepStrip } from "./parts/StepStrip";
import { SignalCard } from "./SignalCard";
import { PulledNumbers } from "./PulledNumbers";
import { BrandMark } from "@/components/public/BrandMark";
import { tokens } from "@/lib/design-tokens";
import type { ReadingSourceWire, ReadingStatusWire } from "@shared/onboarding-reading";
import type { SignalStatusWire } from "@shared/onboarding-signals";

/**
 * C4: Presentation-only two-panel reading screen.
 *
 * Props (C3 controller feeds these - this component does NO fetching):
 *   readingStatus - left panel (sync rows + READ SO FAR)
 *   signalStatus - right panel (signal cards OR loading skeletons)
 *   onAdvance - both CTAs call this (primary "Draft" + secondary "Review later")
 *
 * Signal cards are rendered when signalStatus.status === "done-with-signals".
 * Skeletons (not a spinner) are shown while the run is still loading.
 */

interface Props {
  readingStatus: ReadingStatusWire | null;
  signalStatus: SignalStatusWire | null;
  onAdvance: () => void;
  conversationId: string;
  workspaceId: string;
}

export function OnboardingReading({ readingStatus, signalStatus, onAdvance, conversationId, workspaceId }: Props) {
  // Derive left-panel values from the readingStatus prop (no internal poll).
  const total = readingStatus?.totalDataPoints ?? 0;
  const sourceCount = readingStatus?.sourceCount ?? 0;
  const sources = readingStatus?.sources ?? [];
  const readingDone = readingStatus?.state === "done";

  // Right-panel headline - keyed off signal status.
  const isDoneWithSignals = signalStatus?.status === "done-with-signals";
  const isSettledEmpty = signalStatus?.status === "done-empty";
  const isLoading = !isDoneWithSignals && !isSettledEmpty; // running / null
  const agenticReads = signalStatus?.agenticReads ?? [];

  // One <em> accent word per headline (spec 6.1); the aggregated text content
  // (screen.getByText / toHaveTextContent) still matches the plain-string tests.
  const headline = isDoneWithSignals ? (
    <>Pace found <em>signals</em> worth your attention.</>
  ) : isSettledEmpty ? (
    <>Pace pulled these <em>numbers</em> from your tools.</>
  ) : (
    <>Pace is reading your <em>data</em>.</>
  );

  const cards = isDoneWithSignals ? signalStatus!.cards : [];
  const signalCount = cards.length;

  // The a11y announcement text for the aria-live region.
  const announcement = isDoneWithSignals
    ? `Pace found ${signalCount} ${signalCount === 1 ? "signal" : "signals"}.`
    : "";

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar shrink-0">
        <BrandMark withWordmark />
        <span className="stamp stamp-accent ml-auto">{STEP_PILL_COPY.reading}</span>
      </header>

      <StepStrip screen="reading" />

      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[340px_1fr]">
        {/* LEFT SIDEBAR - Syncing N sources / LIVE · READ-ONLY / per-source rows / READ SO FAR card. */}
        <aside className="hidden md:flex flex-col border-r border-(--rule) bg-(--paper-2) min-h-0">
          <div className="px-5 pt-5 pb-4">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0 rounded-full border-2 border-(--ed-accent)"
                style={{
                  borderTopColor: "transparent",
                  animation: readingDone ? "none" : "readingSpin 0.9s linear infinite",
                  opacity: readingDone ? 0.4 : 1,
                }}
              />
              <div className="font-semibold text-(length:--step-0)">
                {readingDone ? "Synced" : "Syncing"} {sourceCount} {sourceCount === 1 ? "source" : "sources"}
              </div>
            </div>
            <p className="eyebrow mt-2 text-(--ed-accent)">Live · Read-only</p>
          </div>

          {/* Per-source rows. */}
          <div className="flex-1 overflow-auto px-3">
            {sources.map((s) => (
              <SourceRow key={s.source} source={s} />
            ))}
          </div>

          {/* READ SO FAR card. */}
          <div className="p-4 border-t border-(--rule)">
            <div className="card p-3.5">
              <p className="eyebrow">Read so far</p>
              <div className="flex items-baseline gap-2 flex-wrap mt-2">
                <span className="display" style={{ fontSize: "var(--step-3)" }}>
                  {total.toLocaleString()}
                </span>
                <span className="caption">
                  data points across {sourceCount} {sourceCount === 1 ? "tool" : "tools"}
                </span>
              </div>
              <p className="caption mt-2">Read-only. Nothing leaves your workspace.</p>
            </div>
          </div>
        </aside>

        {/* RIGHT - headline + signal cards / skeletons + dual CTA. */}
        <main className="flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto min-h-0">
            <div className="max-w-(--measure) mx-auto px-8 py-10">
              <p className="eyebrow">Reading</p>
              <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
                {headline}
              </h1>
              <p className="mt-3 text-(--ink-2) max-w-(--measure)">Read-only. Nothing leaves your workspace.</p>

              {/* Signal cards / skeletons - the heart of the C4 right panel. */}
              <div role="region" aria-live="polite" aria-label="Signal cards" className="mt-7 relative">
                {/* Visually-hidden announcement for screen readers. */}
                {announcement && (
                  <span
                    style={{
                      position: "absolute",
                      width: 1,
                      height: 1,
                      padding: 0,
                      margin: -1,
                      overflow: "hidden",
                      clip: "rect(0,0,0,0)",
                      whiteSpace: "nowrap",
                      border: 0,
                    }}
                  >
                    {announcement}
                  </span>
                )}

                {isDoneWithSignals ? (
                  /* Populated - render real signal cards. */
                  <div className="flex flex-col gap-3">
                    {cards.map((c, i) => (
                      <SignalCard key={i} card={c} />
                    ))}
                  </div>
                ) : isLoading ? (
                  /* Loading - skeleton cards (skeletons, not spinner). */
                  <div className="flex flex-col gap-3">
                    {[0, 1, 2].map((i) => (
                      <SkeletonCard key={i} />
                    ))}
                  </div>
                ) : null /* settled-empty: no cards, no skeletons - PulledNumbers carries the screen */}
              </div>

              <PulledNumbers reads={agenticReads} conversationId={conversationId} workspaceId={workspaceId} />
            </div>
          </div>

          {/* CTA footer - dual CTAs (spec §5.8), both → onAdvance. */}
          <footer className="border-t border-(--rule) bg-(--paper-2) px-8 py-4 flex items-center justify-end gap-3 shrink-0">
            <button type="button" className="btn btn-line" onClick={onAdvance}>
              Review later
            </button>
            <button type="button" className="btn btn-ink" onClick={onAdvance}>
              Draft my strategy from this
            </button>
          </footer>
        </main>
      </div>

      <style>{`
        @keyframes readingSpin { to { transform: rotate(360deg); } }
        @keyframes readingShimmer {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(250%); }
        }
        @keyframes skeletonPulse {
          0%, 100% { opacity: 0.6; }
          50%       { opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-testid="signal-skeleton"] { animation: none; }
        }
      `}</style>
    </div>
  );
}

/**
 * Shimmer skeleton card - mirrors the SignalCard layout (label + prose
 * lines, plain `.card`, no left rule - SignalCard's own comment: "the kit
 * reserves border-left for .pacecard only"). Task 19 (screenshot pass):
 * this previously used the `.pacecard` idiom for its violet tint + 2px left
 * border, but the card it resolves into isn't a Pace surface, so the
 * skeleton shouldn't preview one either - a plain `.card` needs no left
 * rule, so there is no colour-guard conflict to route around.
 */
function SkeletonCard() {
  return (
    <div data-testid="signal-skeleton" className="card p-3 relative" style={{ animation: "skeletonPulse 1.6s ease-in-out infinite" }}>
      {/* Label line shimmer. */}
      <div className="h-2.5 w-[120px] rounded bg-(--paper-2) mb-2" />
      {/* Prose line shimmers. */}
      <div className="h-2.5 w-[90%] rounded bg-(--paper-2) mb-1" />
      <div className="h-2.5 w-[65%] rounded bg-(--paper-2)" />
    </div>
  );
}

function SourceRow({ source }: { source: ReadingSourceWire }) {
  const isDone = source.status === "done" || source.status === "connected";

  return (
    <div className="flex items-center gap-3 py-2.5 px-2">
      {/* Initial-block (CatalogTile fallback - the reading wire carries no logoUrl). */}
      <div
        aria-hidden="true"
        className="w-8 h-8 rounded-(--r-md) shrink-0 bg-(--paper) border border-(--rule) flex items-center justify-center font-bold text-(--ink-3)"
      >
        {source.displayName.charAt(0)}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="flex-1 min-w-0 font-semibold text-(length:--step--1) truncate">{source.displayName}</span>
          {isDone ? (
            <span aria-label="done" className="shrink-0 text-(--steady) font-semibold">
              ✓
            </span>
          ) : (
            <span className="shrink-0 eyebrow text-(--ed-accent)">Reading…</span>
          )}
        </div>
        <p className="mt-0.5 caption truncate">{source.countLine}</p>

        {/* 3px progress bar: full fill when done/connected, indeterminate shimmer while reading. */}
        <div className="mt-1.5 h-[3px] rounded-full bg-(--rule) overflow-hidden relative">
          {isDone ? (
            <div className="w-full h-full" style={{ background: tokens.gradient.primary }} />
          ) : (
            <div
              className="absolute top-0 left-0 h-full w-2/5 rounded-full"
              style={{ background: tokens.gradient.primary, animation: "readingShimmer 1.4s ease-in-out infinite" }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
