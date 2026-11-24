import { useEffect, useRef, useState } from "react";
import posthog from "posthog-js";
import { PaceOrb } from "@/components/pace/PaceOrb";
import { BrandMark } from "@/components/public/BrandMark";
import { StepStrip } from "./parts/StepStrip";
import { TrailLine, type TrailLineState } from "./parts/TrailLine";
import { useOnboardingGenerationStream, type DraftSummary } from "@/hooks/use-onboarding-generation-stream";

const DRAFTING_LINE = "Drafting your strategy…";
const READING_PLACEHOLDER = "Pace is reading your context…";
const FAST_GEN_PLACEHOLDER_THRESHOLD_MS = 2000;

interface Props {
  conversationId: string;
  workspaceId: string | undefined;
  elapsedSeconds: number;
  onComplete: (draft: DraftSummary, isFallback: boolean) => void;
  /** Fired when the stream never opened or dropped (network, EventSource onerror, a refused token). No draft arrived; the consumer says so and retries nothing itself. */
  onTransportError: () => void;
  /** Fired for application errors emitted by the server as SSE error events (DB failure, persist throw, etc.). Consumer should NOT auto-retry - server may have partially persisted; auto-retry would double-spend or race on persistence cleanup (eng-review codex P1 finding). */
  onApplicationError: (code: string) => void;
}

export function OnboardingProcessing({
  conversationId,
  workspaceId,
  elapsedSeconds,
  onComplete,
  onTransportError,
  onApplicationError,
}: Props) {
  const stream = useOnboardingGenerationStream({
    conversationId,
    workspaceId,
    enabled: true,
  });

  const completedRef = useRef(false);
  const erroredRef = useRef(false);
  const firstThinkingFiredRef = useRef(false);
  const startTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (startTimeRef.current === null) startTimeRef.current = Date.now();
    if (stream.status === "thinking" && !firstThinkingFiredRef.current && (stream.currentLine.length > 0 || stream.thinkingLines.length > 0)) {
      firstThinkingFiredRef.current = true;
      const ms = Date.now() - (startTimeRef.current ?? Date.now());
      posthog.capture("onboarding_streaming_first_token_ms", { ms });
    }
  }, [stream.status, stream.currentLine, stream.thinkingLines]);

  useEffect(() => {
    if (stream.status === "complete" && stream.draft && !completedRef.current) {
      completedRef.current = true;
      posthog.capture("onboarding_streaming_completed", {
        isFallback: stream.isFallback,
        totalSeconds: elapsedSeconds,
        recoveryUsed: stream.thinkingLines.includes(DRAFTING_LINE),
      });
      onComplete(stream.draft, stream.isFallback);
    }
  }, [stream.status, stream.draft, stream.isFallback, stream.thinkingLines, elapsedSeconds, onComplete]);

  useEffect(() => {
    if (stream.status === "error" && !erroredRef.current) {
      erroredRef.current = true;
      posthog.capture("onboarding_streaming_error", {
        code: stream.error,
        isTransport: stream.errorIsTransport,
        recoveryUsed: stream.thinkingLines.includes(DRAFTING_LINE),
      });
      // Two kinds, worded differently by the consumer. Neither is retried
      // here: after an application error the server's state may be partial,
      // and a retry would spend twice and race the cleanup.
      if (stream.errorIsTransport) {
        onTransportError();
      } else {
        onApplicationError(stream.error || "unknown_error");
      }
    }
  }, [stream.status, stream.error, stream.errorIsTransport, stream.thinkingLines, onTransportError, onApplicationError]);

  // Auto-scroll the trail to the latest line ONLY when the user is already at
  // the bottom of the panel. If they scrolled up to re-read earlier reasoning,
  // don't yank them back. (DD5 fix from design review.)
  const trailEndRef = useRef<HTMLDivElement | null>(null);
  const trailPanelRef = useRef<HTMLDivElement | null>(null);
  const [isUserAtBottom, setIsUserAtBottom] = useState(true);

  useEffect(() => {
    const panel = trailPanelRef.current;
    if (!panel) return;
    const onScroll = () => {
      const distanceFromBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
      setIsUserAtBottom(distanceFromBottom < 24);  // 24px threshold absorbs subpixel jitter
    };
    panel.addEventListener("scroll", onScroll, { passive: true });
    return () => panel.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (isUserAtBottom) {
      trailEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [stream.thinkingLines.length, stream.currentLine.length, isUserAtBottom]);

  // Fast-generation placeholder: when thinking has been active for >2s but no
  // deltas have arrived yet, show a soft "Pace is reading your context…" line
  // so the trail panel never renders empty during the connecting-to-first-token
  // window. (DD4 fix from design review.)
  const [showReadingPlaceholder, setShowReadingPlaceholder] = useState(false);
  useEffect(() => {
    if (stream.status !== "thinking") {
      setShowReadingPlaceholder(false);
      return;
    }
    if (stream.thinkingLines.length > 0 || stream.currentLine.length > 0) {
      setShowReadingPlaceholder(false);
      return;
    }
    const timer = window.setTimeout(() => setShowReadingPlaceholder(true), FAST_GEN_PLACEHOLDER_THRESHOLD_MS);
    return () => window.clearTimeout(timer);
  }, [stream.status, stream.thinkingLines.length, stream.currentLine.length]);

  const allLines = [
    ...stream.thinkingLines.map((t) => ({
      t,
      state: t === DRAFTING_LINE ? ("drafting" as TrailLineState) : ("done" as TrailLineState),
    })),
  ];
  if (stream.currentLine && stream.status !== "complete") {
    allLines.push({ t: stream.currentLine, state: "streaming" as TrailLineState });
  }
  // Fast-gen placeholder: only render when no other content is on screen
  if (showReadingPlaceholder && allLines.length === 0) {
    allLines.push({ t: READING_PLACEHOLDER, state: "active" as TrailLineState });
  }

  // Status indicator visual: green dot for live streaming, amber static for error.
  const isErrorState = stream.status === "error";
  const indicatorColor = isErrorState ? "var(--caution)" : "var(--steady)";
  const indicatorAnimation = isErrorState ? "none" : "phasePulse 1.6s ease-in-out infinite";
  const indicatorLabel = isErrorState ? "connection lost" : "streaming live";

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar shrink-0">
        <BrandMark withWordmark />
        <span role="status" aria-live="polite" className="stamp stamp-accent ml-auto">
          Pace is thinking · {elapsedSeconds}s
        </span>
      </header>

      <StepStrip screen="processing" />

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 md:px-10">
        <PaceOrb size={140} state="thinking" />

        <p className="eyebrow mt-8">Thinking</p>
        <h1 className="display mt-2 text-center" style={{ fontSize: "var(--step-4)" }}>
          Building your <em>strategy</em>.
        </h1>
        <p className="mt-3 text-(--ink-2) max-w-(--measure) text-center">
          A senior chief of staff would spend a week on this. Pace works through it in real time,
          and shows you the reasoning, not just the answer.
        </p>

        {/* Streaming reasoning trail panel */}
        <div ref={trailPanelRef} className="card w-full max-w-[760px] mt-8 max-h-[50vh] overflow-y-auto">
          <div className="flex items-center justify-between px-4 py-3 border-b border-(--rule)">
            <span className="eyebrow">Pace&apos;s reasoning</span>
            <span
              data-testid="trail-status-indicator"
              className="flex items-center gap-1.5 text-(length:--step--1) text-(--ink-3)"
            >
              <span aria-hidden="true" className="dot" style={{ background: indicatorColor, animation: indicatorAnimation }} />
              {indicatorLabel}
            </span>
          </div>
          <div role="status" aria-live="polite">
            {allLines.map((line, i) => (
              <TrailLine key={i} t={line.t} state={line.state} delay={`${i * 0.05}s`} />
            ))}
            <div ref={trailEndRef} />
          </div>
        </div>
      </main>

      <style>{`
        @keyframes phasePulse { 0%,100% { opacity:1; } 50% { opacity:0.45; } }
        @keyframes caret { 50% { opacity:0; } }
        @keyframes trailIn {
          from { opacity:0; transform: translateY(6px); }
          to   { opacity:1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
