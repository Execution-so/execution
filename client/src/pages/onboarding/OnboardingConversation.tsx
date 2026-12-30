import { useEffect, useRef } from "react";
import { Link } from "wouter";
import { computeTextareaHeight } from "./textarea-autosize";
import { PaceOrb } from "@/components/pace/PaceOrb";
import { ProfileField } from "./parts/ProfileField";
import { Bubble, type BubbleChip } from "./parts/Bubble";
import { StepStrip } from "./parts/StepStrip";
import { stateToProfile } from "./state-to-profile";
import { KrDraftRow } from "./parts/KrDraftRow";
import type { OnboardingDraftSummary, OnboardingExtractedState } from "@shared/onboarding";
import { BrandMark } from "@/components/public/BrandMark";
import { onboardingCopy } from "@/lib/copy/onboarding";

interface Message {
  id: string;
  role: "assistant" | "user";
  content: string;
  timestamp: Date;
}

interface Props {
  review?: OnboardingDraftSummary | null;
  onReturn?: () => void;
  selfHosted?: boolean;
  messages: Message[];
  extractedState: OnboardingExtractedState;
  inputValue: string;
  onInputChange: (v: string) => void;
  onSend: () => void;
  onChipClick: (label: string) => void;
  chips: BubbleChip[];
  isTyping: boolean;
  /** Self-hosted installs: skips the interview and fills the workspace with a sample plan. */
  onUseSampleData?: () => void;
  isCreatingSampleData?: boolean;
  /** A self-hosted server with no AI key: say so and stop taking answers, since none can be read. */
  aiNotConfigured?: boolean;
}

function relativeTime(timestamp: Date): string {
  const diffMs = Date.now() - timestamp.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins === 1) return "1 min ago";
  return `${mins} min ago`;
}

export function OnboardingConversation({
  messages,
  extractedState,
  review, onReturn, selfHosted,
  inputValue,
  onInputChange,
  onSend,
  onChipClick,
  chips,
  isTyping,
  onUseSampleData,
  isCreatingSampleData = false,
  aiNotConfigured = false,
}: Props) {
  const profile = stateToProfile(extractedState);
  const filled = profile.filter((f) => f.value).length;
  const pct = Math.round((filled / profile.length) * 100);
  // Single source of truth for the header progress bar (eng-review E3):
  // total derives from `profile`, the one question array. profile.length === 9
  // (the 9 interview questions tracked in stateToProfile; teamName is a
  // sub-field merged into the okrScope row and NOT a separate sidebar row).
  const total = profile.length;
  const threadRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages.length, isTyping]);

  // Auto-grow the composer: reset to "auto" first so it can SHRINK when text
  // is deleted, then size to content via the pure helper. Keyed on inputValue
  // so it also fires when the value is cleared externally (after send).
  // (eng-review E1/E4.)
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    const { height, overflowY } = computeTextareaHeight(el.scrollHeight);
    el.style.height = `${height}px`;
    el.style.overflowY = overflowY;
  }, [inputValue]);

  const canSend = !aiNotConfigured && inputValue.trim().length > 0;
  const lastAssistantMessageIdx = messages.findLastIndex(
    (m) => m.role === "assistant",
  );

  return (
    <div className="min-h-dvh h-dvh flex flex-col bg-(--paper) text-(--ink-1)">
      {/* HEADER: mark + wordmark. No step pill/Skip here, the conversation step
          has neither (see stepper.ts STEP_PILL_COPY). */}
      <header className="topbar shrink-0">
        <BrandMark withWordmark />
      </header>

      <StepStrip screen={review ? "success" : "conversation"} />
      {!review && <div className="flex flex-wrap items-center justify-center gap-2 px-3 pb-2 caption">
        {onboardingCopy.conversation.quickStart.prompt}
        <Link href="/onboarding/goals" className="btn btn-line btn-sm">{onboardingCopy.conversation.quickStart.action}</Link>
      </div>}

      {/* minHeight: 0 - without it this grid item's default min-height:auto inflates
          the implicit row to the aside's tall content (Strategy Profile + 9 fields),
          pushing <main> and its bottom-pinned composer below the viewport with no
          scroll escape (matches OnboardingReading's aside). */}
      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[340px_1fr]">
        <aside className="hidden md:flex flex-col border-r border-(--rule) bg-(--paper-2) min-h-0">
          <div className="px-5 pt-5 pb-4">
            <p className="eyebrow">Strategy Profile</p>
            <p className="caption mt-2">
              Pace is building a picture of your company as we talk. This
              becomes the foundation for your first OKRs.
            </p>
            <div className="mt-4 flex justify-between caption">
              <span>Captured</span>
              <span className="text-(--ed-accent)">
                {filled} of {profile.length}
              </span>
            </div>
          </div>
          <div className="flex-1 overflow-auto">
            {profile.map((f, i) => (
              <ProfileField
                key={f.key}
                label={f.label}
                value={f.value}
                idx={i}
              />
            ))}
          </div>
          <p className="px-5 py-3.5 border-t border-(--rule) caption">
            {selfHosted ? "Your configured AI provider processes this conversation." : <>Anthropic processes your conversation and relevant workspace context. <a href="/privacy-policy" target="_blank" rel="noreferrer" className="underline">Privacy Policy</a></>}
          </p>
        </aside>

        <main className="flex flex-col min-h-0 relative">
          <div className="px-7 py-4 border-b border-(--rule) flex items-center gap-3.5 relative">
            <PaceOrb size={36} state="idle" />
            <div className="flex-1">
              <div className="font-semibold text-(length:--step-0)">Pace</div>
              <div className="eyebrow mt-1 text-(--ed-accent) hidden sm:block">
                Strategy Co-pilot
              </div>
            </div>
            <span className="stamp stamp-accent">
              {review ? "Refine draft" : filled + " of " + total + " captured"}
            </span>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={filled}
              aria-valuetext={`${filled} of ${total} captured`}
              aria-label="Onboarding progress"
              className="absolute left-0 right-0 -bottom-px h-[3px] bg-(--rule) overflow-hidden"
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  background:
                    "linear-gradient(90deg, var(--ed-accent), var(--ed-accent))",
                  transition: "width 400ms",
                }}
              />
            </div>
          </div>

          <details className="md:hidden px-4 py-2 caption max-h-[28dvh] overflow-auto shrink-0">
            <summary>Review strategy profile</summary>
            {profile.map((f, i) => <ProfileField key={f.key} label={f.label} value={f.value} idx={i} />)}
          </details>
          {review && <section className="px-4 py-2 max-h-[32dvh] overflow-auto shrink-0 border-b border-(--rule)">
            <button type="button" className="btn btn-line btn-sm mb-2" disabled={isTyping} onClick={onReturn}>Return to draft</button>
            {review.objectives.map(obj => <div key={obj.id}><strong>{obj.title}</strong>
              {obj.keyResults.map(kr => <KrDraftRow key={kr.id} kr={kr} />)}</div>)}
          </section>}
          <div
            ref={threadRef}
            className="flex-1 overflow-auto px-7 pt-6 pb-3.5 min-h-0"
          >
            {messages.map((m, i) => {
              const isLastAssistant =
                m.role === "assistant" && i === lastAssistantMessageIdx;
              return (
                <Bubble
                  key={m.id}
                  who={m.role === "assistant" ? "pace" : "user"}
                  t={m.content}
                  time={
                    m.role === "assistant"
                      ? relativeTime(m.timestamp)
                      : undefined
                  }
                  chips={
                    isLastAssistant && chips.length > 0
                      ? chips.map((c) => ({
                          label: c.label,
                          onClick: () => onChipClick(c.label),
                        }))
                      : undefined
                  }
                />
              );
            })}
            {isTyping && <Bubble who="pace" t="" typing />}
          </div>

          <div className="px-7 pt-2.5 pb-5 shrink-0">
            {aiNotConfigured && (
              <p className="alert-drift mb-3" role="alert">
                {onboardingCopy.conversation.aiNotConfigured}
              </p>
            )}
            <div className="field">
              <label className="label" htmlFor="pace-composer">
                Message Pace
              </label>
              <div className="flex items-end gap-3">
                <textarea
                  ref={composerRef}
                  id="pace-composer"
                  value={inputValue}
                  onChange={(e) => onInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      if (canSend) onSend();
                    }
                  }}
                  placeholder="Type your answer…"
                  rows={1}
                  className="input flex-1 min-w-0"
                  style={{
                    resize: "none",
                    minHeight: 24,
                    overflowY: "hidden",
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                  }}
                />
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!canSend}
                  aria-label="Send message"
                  className="btn btn-ink shrink-0 [@media(pointer:coarse)]:min-h-11"
                >
                  Send
                </button>
              </div>
              <div className="mt-2 hidden md:flex [@media(pointer:coarse)]:hidden items-center gap-4 caption">
                <span>↵ to send</span>
                <span>⇧↵ for new line</span>
              </div>
            </div>
            <p className="mt-2 caption text-center">
              {selfHosted ? "Your configured AI provider processes your answers." : "Anthropic processes your answers and relevant workspace context."}
            </p>
            {onUseSampleData && (
              <p className="mt-3 caption flex items-center justify-center gap-3">
                {onboardingCopy.conversation.sampleData.prompt}
                <button
                  type="button"
                  onClick={onUseSampleData}
                  disabled={isCreatingSampleData}
                  className="btn btn-line btn-sm"
                >
                  {isCreatingSampleData
                    ? onboardingCopy.conversation.sampleData.pending
                    : onboardingCopy.conversation.sampleData.action}
                </button>
              </p>
            )}

          </div>
        </main>
      </div>
    </div>
  );
}
