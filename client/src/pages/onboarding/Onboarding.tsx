import { useEffect, useRef, useState } from "react";
import posthog from "posthog-js";
import { Redirect, useLocation, useSearch } from "wouter";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { tokens } from "@/lib/design-tokens";
import { OnboardingConversation } from "./OnboardingConversation";
import { OnboardingProcessing } from "./OnboardingProcessing";
import { OnboardingSuccess } from "./OnboardingSuccess";
import { useOnboardingDraft } from "@/hooks/use-onboarding-draft";
import { useOnboardingConfig } from "@/hooks/use-onboarding-config";
import { githubReturnError, useGithubReturn } from "@/hooks/use-github-app";
import { OnboardingConnect } from "./OnboardingConnect";
// OnboardingReading (the per-source Reading SCREEN) is intentionally NOT rendered
// in the live flow right now - it's too thin with sparse data. OnboardingReadingAuto
// runs the SAME sampler + grounding but auto-advances. Restore <OnboardingReading>
// here when the Step-3 cold-start signal engine fills it with real signal cards.
import { OnboardingReadingAuto } from "./OnboardingReadingAuto";
import { SignalReadingFlow } from "./SignalReadingFlow";
import {
  ONBOARDING_FIRST_QUESTION,
  ONBOARDING_REFINE_PROMPT,
  ONBOARDING_DISCARD_PROMPT,
} from "@shared/onboarding";
import {
  emptyOnboardingState,
  type OnboardingExtractedState,
} from "@shared/onboarding";
import { type Screen, nextScreenAfterConnect } from "./stepper";
import { onboardingCopy } from "@/lib/copy/onboarding";
import { JoinRequestOffer } from "@/edition";

interface Message {
  id: string;
  role: "assistant" | "user";
  content: string;
  timestamp: Date;
}

const SESSION_KEY = "onboarding-session";
/** Asks for the interview on a server that would open the quick start instead (QuickStart links here with it). */
const INTERVIEW_PARAM = "interview";

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface SessionSnapshot {
  messages: Message[];
  extractedState: OnboardingExtractedState;
  conversationId: string | null;
  chips: { label: string }[];
  screen: Screen;
  /** Seconds the generation timer counted, so "Drafted in Ns" survives a reload. */
  elapsed: number;
  pendingRefinement?: boolean;
}

/**
 * Rehydrate the in-progress onboarding session from sessionStorage. JSON
 * round-trips Date as ISO strings, but OnboardingConversation.relativeTime calls
 * timestamp.getTime() in render (the welcome message always shows) - so an
 * unrevived ISO string crashes on first paint. We revive every timestamp and, if
 * ANY is invalid (NaN), discard the ENTIRE blob and start fresh. Called once via
 * a lazy useState initializer so rehydration happens BEFORE first render.
 */
/**
 * The signed-in user's id, read from the access token so it is known before
 * first paint (useAuth's user is not). Null when there is no readable token.
 */
function tokenUserId(): string | null {
  try {
    const payload = localStorage.getItem("accessToken")?.split(".")[1];
    if (!payload) return null;
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).userId ?? null;
  } catch {
    return null;
  }
}

function loadSession(): SessionSnapshot | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const blob = JSON.parse(raw);
    // The saved interview belongs to whoever was signed in when it was
    // written. Another account in the same tab starts clean: the answers are
    // not theirs to read, and the server refuses the conversation id.
    if ((blob.owner && blob.owner !== tokenUserId()) || (blob.workspace && blob.workspace !== localStorage.getItem("currentWorkspaceId"))) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    const messages: Message[] = (blob.messages ?? []).map((m: any) => ({
      ...m,
      timestamp: new Date(m.timestamp),
    }));
    // Date-revival NaN guard: any invalid timestamp → discard the whole blob.
    if (messages.some((m) => Number.isNaN(m.timestamp.getTime()))) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return {
      messages,
      extractedState: blob.extractedState ?? emptyOnboardingState(),
      conversationId: blob.conversationId ?? null,
      chips: blob.chips ?? [],
      screen: blob.screen ?? "conversation",
      pendingRefinement: Boolean(blob.pendingRefinement),
      elapsed: typeof blob.elapsed === "number" ? blob.elapsed : 0,
    };
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export default function Onboarding() {
  const { user, currentWorkspace, refreshWorkspaces, refreshUser } = useAuth();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  // Rehydrate an in-progress session BEFORE first paint (lazy initializers).
  // This is also the GitHub full-page-redirect survival mechanism - the connect
  // step navigates away, and on return loadSession restores {messages, screen,…}.
  // Crash-safe: loadSession revives Date timestamps + discards any NaN blob.
  const seededRef = useRef(loadSession());
  const seeded = seededRef.current;
  const [screen, setScreen] = useState<Screen>(seeded?.screen ?? "conversation");
  const [messages, setMessages] = useState<Message[]>(
    seeded?.messages ?? [
      {
        id: "welcome",
        role: "assistant",
        content: ONBOARDING_FIRST_QUESTION,
        timestamp: new Date(),
      },
    ],
  );
  const [extractedState, setExtractedState] = useState<OnboardingExtractedState>(
    seeded?.extractedState ?? emptyOnboardingState(),
  );
  // No chips on Q1: the company question is answered in the user's own
  // words, never a one-tap category (design partner demo, 2026-06-23).
  const [chips, setChips] = useState<{ label: string }[]>(seeded?.chips ?? []);
  const [conversationId, setConversationId] = useState<string | null>(
    seeded?.conversationId ?? null,
  );
  const [inputValue, setInputValue] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [elapsed, setElapsed] = useState(seeded?.elapsed ?? 0);
  const [pendingRefinement, setPendingRefinement] = useState(seeded?.pendingRefinement ?? false);
  const [isCreatingSampleData, setIsCreatingSampleData] = useState(false);
  const [generationFallback, setGenerationFallback] = useState(false);
  const elapsedRef = useRef<number | null>(null);

  const { draft, resume, isLoading: draftLoading, commit, discard, isCommitting, isDiscarding } =
    useOnboardingDraft(currentWorkspace?.id, user?.id);

  // Part 3 config gate. While pending, onboardingConfig is undefined → the
  // auto-skip effects HOLD (never treat undefined as "skip"). On error we
  // fail-closed: connectReadingEnabled resolves to false (Part-2 auto-skip).
  const { data: onboardingConfig, isError: configIsError } = useOnboardingConfig(
    currentWorkspace?.id,
  );
  // boolean | undefined: undefined (pending) → hold; false → auto-skip; true → real screens.
  const connectReadingEnabled = configIsError
    ? false
    : onboardingConfig?.connectReadingEnabled;
  const composioConnectEnabled = onboardingConfig?.composioConnectEnabled ?? false;
  // What Pace says when no AI key can be reached. A self-hosted install (the
  // one that offers sample data) is told where the key goes and offered the
  // sample data way in. On Cloud the user cannot fix it, so Pace says what it
  // says for any outage.
  const selfHosted = Boolean(onboardingConfig?.sampleDataAvailable);
  const aiNotConfiguredLine = selfHosted
    ? onboardingCopy.conversation.aiNotConfigured
    : onboardingCopy.conversation.errors.aiUnavailable;
  // Cold-start signal engine master flag (B4 /config field). Mirrors the
  // connectReadingEnabled fail-closed read: config error → false → legacy
  // OnboardingReadingAuto path (flag-off parity). Only flips ON the new
  // signal-reading flow when true AND a conversationId exists.
  const signalEngineEnabled = configIsError
    ? false
    : onboardingConfig?.signalEngineEnabled;

  useEffect(() => {
    posthog.capture("onboarding_view");
  }, []);

  // The connect step sends the browser to GitHub and GitHub sends it back
  // here. A failed install used to come back looking exactly like a fresh page.
  const githubReturn = useGithubReturn();
  useEffect(() => {
    if (githubReturn?.outcome === "error") toast.error(githubReturnError(githubReturn));
  }, [githubReturn]);

  // Persist the live session so a full-page navigation (GitHub install) or an
  // accidental reload recovers it. Dates serialize to ISO strings; loadSession
  // revives them on the way back in.
  useEffect(() => {
    try {
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ owner: tokenUserId(), workspace: currentWorkspace?.id, messages, extractedState, conversationId, chips, screen, elapsed, pendingRefinement }),
      );
    } catch {
      /* quota / private mode - non-fatal */
    }
  }, [messages, extractedState, conversationId, chips, screen, elapsed, pendingRefinement]);

  useEffect(() => {
    if (screen !== "processing") return;
    const start = Date.now();
    elapsedRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 500) as unknown as number;
    return () => {
      if (elapsedRef.current !== null) window.clearInterval(elapsedRef.current);
    };
  }, [screen]);

  const resumed = useRef(false);
  useEffect(() => {
    if (!resume || resumed.current || conversationId || messages.length > 1 || !resume.messages.length) return;
    resumed.current = true;
    setConversationId(resume.conversationId);
    setExtractedState(resume.extractedState);
    setMessages(resume.messages.map(m => ({ ...m, timestamp: new Date(m.timestamp) })));
    if (resume.complete && !draft) setScreen("connect");
  }, [resume, conversationId, messages.length, draft]);

  // Phase 2: rehydrate the success screen if a draft exists from a prior session.
  useEffect(() => {
    if (draftLoading) return;
    if (draft && screen === "conversation" && messages.length <= 1) {
      // Only auto-rehydrate when the user hasn't sent any messages this session
      // otherwise we'd interrupt an in-progress refine.
      setScreen("success");
    }
  }, [draftLoading, draft, screen, messages.length]);

  // Phase 2: if we landed on success but the draft GET resolved to null
  // (race: generation succeeded server-side but the cache invalidate raced
  // the navigation), rewind to conversation so the user can retry.
  useEffect(() => {
    if (!draftLoading && !draft && screen === "success") {
      setScreen("conversation");
    }
  }, [draftLoading, draft, screen]);

  // Defensive: never sit in the post-conversation chain (connect/reading/
  // processing) without a conversationId. Shouldn't happen - isComplete
  // implies the server returned one, and startGeneration bails out early.
  // Rewinds quietly via effect to avoid calling setScreen inside render.
  // DECLARATION ORDER MATTERS: this effect is declared BEFORE the auto-skip
  // effects so that, on the null-conversationId edge, the auto-skip's
  // startGeneration() fallback-success write wins the same flush (last
  // setScreen wins) - preserving the legacy no-conversation fallback path.
  useEffect(() => {
    if (
      (screen === "connect" || screen === "reading" || screen === "processing") &&
      !conversationId
    ) {
      setScreen("conversation");
    }
  }, [screen, conversationId]);

  // Part 3: connect/reading auto-skip ONLY when the config flag resolved FALSE
  // (fail-closed to the legacy placeholder behavior). The flag gates these:
  //   undefined (config pending) → HOLD - do nothing; never treat undefined as
  //     "skip" (otherwise we'd race past the real screens before config lands).
  //   false → auto-skip to processing (Part-2 parity).
  //   true  → render the real screens (no auto-skip; transitions are user-driven).
  // The defensive null-conversationId rewind effect above is declared BEFORE
  // these so its setScreen("conversation") and the auto-skip's fallback-success
  // write resolve in the documented order on the null-conversationId edge.
  useEffect(() => {
    if (connectReadingEnabled !== false) return; // pending (undefined) or enabled (true) → don't auto-skip
    // INVARIANT: every entry into processing goes through startGeneration().
    if (screen === "connect") {
      const next = nextScreenAfterConnect(0); // flag-off path: 0 tools → "processing"
      if (next === "processing") {
        void startGeneration(); // resets elapsed/phase + null-conversationId guard
      } else {
        setScreen(next); // "reading" - startGeneration() fires from the reading effect
      }
    }
  }, [screen, connectReadingEnabled]);

  useEffect(() => {
    if (connectReadingEnabled !== false) return;
    if (screen === "reading") void startGeneration();
  }, [screen, connectReadingEnabled]);

  async function sendUserMessage(content: string): Promise<void> {
    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      content,
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsTyping(true);
    setChips([]);

    const token = localStorage.getItem("accessToken");
    let nextConversationId = conversationId;
    try {
      const res = await fetch("/api/pulse/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({
          message: content,
          workspaceId: currentWorkspace?.id,
          conversationId,
          priorState: extractedState,
          clientHistory: [...messages, userMsg].map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });
      const body = await res.json();
      const data = body.data ?? {};
      const trialEndedLine =
        typeof body.error === "string" && body.error.trim().length > 0
          ? body.error
          : "This workspace is read-only. An owner or admin can choose Team or Business in Billing. Unpaid workspaces may be deleted at least 90 days after the trial or plan ends.";
      const assistant: Message = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content:
          data.response ??
          (res.status === 402 || body.code === "TRIAL_ENDED"
            ? trialEndedLine
            : body.error === "ai_not_configured"
              ? aiNotConfiguredLine
              : body.error === "ai_key_rejected"
                ? selfHosted
                  ? onboardingCopy.conversation.errors.aiKeyRejectedSelfHosted
                  : onboardingCopy.conversation.errors.aiKeyRejected
                : body.error === "ai_unavailable"
                  ? onboardingCopy.conversation.errors.aiUnavailable
                  : onboardingCopy.conversation.errors.generic),
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, assistant]);
      if (!res.ok) return;
      if (data.conversationId) {
        setConversationId(data.conversationId);
        nextConversationId = data.conversationId;
      }
      if (data.extractedState) setExtractedState(data.extractedState);
      if (Array.isArray(data.chips)) setChips(data.chips);
      if (pendingRefinement || draft) {
        // After Refine, any next user-message-with-extracted-state is enough to
        // re-draft. Existing extracted state is already complete (we wouldn't
        // have had a draft otherwise), so the server answers isComplete true
        // again: this branch comes first, or a refinement lands on the connect
        // step a second time. Refine re-generation does NOT re-walk steps 2-3
        // (spec edge case: tools connected in the first pass are already
        // connected and read).
        setPendingRefinement(false);
        await startGeneration(nextConversationId);
      } else if (data.isComplete) {
        // Step 2 (connect) - auto-skipped in Part 2 by the effects below.
        setScreen("connect");
      }
    } catch {
      const errMsg: Message = {
        id: `e-${Date.now()}`,
        role: "assistant",
        content: onboardingCopy.conversation.errors.generic,
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsTyping(false);
    }
  }

  // A draft that did not arrive: back to the conversation with Pace's line.
  // Nothing is retried on its own. The person's next message drafts again,
  // and a new draft replaces any that the failed run did save.
  function rewindWithLine(content: string): void {
    setScreen("conversation");
    setPendingRefinement(false);
    setMessages((prev) => [
      ...prev,
      { id: `e-${Date.now()}`, role: "assistant", content, timestamp: new Date() },
    ]);
  }

  // INVARIANT (spec §1): every entry into "processing" MUST go through
  // startGeneration(). It owns the elapsed reset and the
  // null-conversationId fallback. A bare setScreen("processing") would leave a
  // stale elapsed counter visible after discard + re-completion.
  // The optional param exists because sendUserMessage's closure sees a stale
  // `conversationId` (pitfall: useState in async flows) - it passes the fresh
  // id explicitly. The auto-skip effects read fresh state, so they omit it.
  async function startGeneration(convId: string | null = conversationId): Promise<void> {
    setScreen("processing");
    setElapsed(0);
    if (!convId) {
      setGenerationFallback(true);
      setScreen("success");
      return;
    }
    // OnboardingProcessing mounts useOnboardingGenerationStream and drives the
    // rest via onComplete / onTransportError / onApplicationError props.
  }

  async function handleCommit(): Promise<void> {
    try {
      await commit();
      if (draft) {
        const krCount = draft.objectives.reduce((s, o) => s + o.keyResults.length, 0);
        const draftAgeSeconds = Math.floor(
          (Date.now() - new Date(draft.createdAt).getTime()) / 1000,
        );
        posthog.capture("onboarding_draft_committed", {
          objectivesCount: draft.objectives.length,
          keyResultsCount: krCount,
          initiativesCount: draft.initiatives.length,
          focusArea: draft.focusArea,
          isFallback: generationFallback,
          draftAgeSeconds,
        });
      }
      // Terminal: the draft committed - drop the in-progress session.
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        /* non-fatal */
      }
      // Commit flips workspace.onboardingCompleted server-side, but AuthContext
      // holds user/currentWorkspace in plain useState (not React Query) - it
      // only re-reads that flag on an explicit refresh. Without this, the
      // dashboard mounts with the pre-onboarding (false) snapshot and
      // FirstTimeTour / SurfaceCoachmarks stay hidden until some unrelated
      // action happens to call refreshUser() later in the session.
      await refreshUser();
      setLocation(draft ? "/plans/" + draft.planId : "/dashboard");
    } catch {
      toast.error("Couldn't save your strategy. Try again?");
    }
  }

  // Self-hosted installs only (the config flag is false on Cloud). Pulse-style
  // call: Authorization AND x-workspace-id, the server needs both.
  async function handleUseSampleData(): Promise<void> {
    if (!currentWorkspace) return;
    setIsCreatingSampleData(true);
    try {
      const res = await fetch("/api/onboarding/sample-data", {
        method: "POST",
        headers: {
          ...authHeaders(localStorage.getItem("accessToken")),
          "x-workspace-id": currentWorkspace.id,
        },
      });
      // 409: this workspace is already set up, so the dashboard is where it belongs.
      if (!res.ok && res.status !== 409) throw new Error(`sample data ${res.status}`);
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        /* non-fatal */
      }
      // Same reason as handleCommit: AuthContext re-reads onboardingCompleted only on refresh.
      await refreshUser();
      setLocation("/dashboard");
    } catch {
      toast.error(onboardingCopy.conversation.sampleData.failed);
      setIsCreatingSampleData(false);
    }
  }

  async function handleDiscard(): Promise<void> {
    try {
      if (draft) {
        const draftAgeSeconds = Math.floor(
          (Date.now() - new Date(draft.createdAt).getTime()) / 1000,
        );
        posthog.capture("onboarding_draft_discarded", {
          objectivesCount: draft.objectives.length,
          draftAgeSeconds,
          wasFallback: generationFallback,
        });
      }
      await discard();
      setChips([]);
      setScreen("conversation");
      setMessages((prev) => [
        ...prev,
        {
          id: `discard-${Date.now()}`,
          role: "assistant",
          content: ONBOARDING_DISCARD_PROMPT,
          timestamp: new Date(),
        },
      ]);
    } catch {
      toast.error("Couldn't discard the draft. Try again?");
    }
  }

  function handleRefine(): void {
    if (draft) {
      const draftAgeSeconds = Math.floor(
        (Date.now() - new Date(draft.createdAt).getTime()) / 1000,
      );
      posthog.capture("onboarding_draft_refined", {
        objectivesCount: draft.objectives.length,
        draftAgeSeconds,
      });
    }
    setPendingRefinement(true);
    setChips([]);
    setScreen("conversation");
    setMessages((prev) => [
      ...prev,
      {
        id: `refine-${Date.now()}`,
        role: "assistant",
        content: ONBOARDING_REFINE_PROMPT,
        timestamp: new Date(),
      },
    ]);
  }

  function onSend(): void {
    const text = inputValue.trim();
    if (!text) return;
    setInputValue("");
    void sendUserMessage(text);
  }

  function onChipClick(label: string): void {
    void sendUserMessage(label);
  }

  if (!user) return null;
  // The creator interview is the owner's. Everyone else lands on Momentum.
  // After every hook above: an early return before one breaks the hook order.
  if (currentWorkspace && currentWorkspace.role !== "owner") return <Redirect to="/dashboard" />;

  // A self-hosted server starts a new account on the quick start: it works with
  // no AI key, and the interview does not. The quick start links back here with
  // ?interview=1. An interview under way or a draft waiting for review stays.
  const interviewStarted =
    !!seeded && (!!seeded.conversationId || seeded.messages.length > 1 || seeded.screen !== "conversation");
  if (
    selfHosted &&
    !interviewStarted &&
    !resume?.messages.length &&
    !draftLoading &&
    !draft &&
    !new URLSearchParams(search).has(INTERVIEW_PARAM)
  ) {
    return <Redirect to="/onboarding/goals" replace />;
  }

  if (screen === "connect") {
    // Flag ON → the real Connect screen. Flag OFF/pending → null while the
    // auto-skip effect advances (OFF) or holds (pending) - both paint on the
    // same near-black body background, no perceptible flash.
    if (connectReadingEnabled === true && currentWorkspace?.id) {
      return (
        <OnboardingConnect
          workspaceId={currentWorkspace.id}
          composioConnectEnabled={composioConnectEnabled}
          onAdvance={(next) => {
            if (next === "reading") setScreen("reading");
            else void startGeneration();
          }}
          onConnectGithub={(redirectUrl) => {
            // Session was already persisted during the render that landed on
            // screen:'connect' (the persist effect runs on commit, before this
            // handler is reachable); loadSession restores it on return.
            // The GitHub callback returns to /onboarding (Task 11) and
            // loadSession restores {messages, screen:"connect", …}.
            window.location.href = redirectUrl;
          }}
        />
      );
    }
    return null; // flag off/pending → auto-skip effect (off) or hold (pending)
  }

  if (screen === "reading") {
    // Flag ON → the auto-advance interstitial: it runs the sampler (grounding
    // persists to workspace_signals) and auto-advances to generation on done -
    // no thin sidebar, no manual "Draft" click (consent folded into Connect's
    // Continue). Flag OFF/pending → null (auto-skip / hold).
    if (connectReadingEnabled === true && currentWorkspace?.id) {
      // Signal engine ON (and a conversationId exists) → the signal-reading flow
      // (D8: interstitial while running → two-panel screen on signals → silent
      // auto-advance on done-empty/error/cap). FLAG-OFF PARITY: when the engine
      // flag is false/undefined the OnboardingReadingAuto branch below runs
      // EXACTLY as before - byte-identical to today.
      if (signalEngineEnabled === true && conversationId) {
        return (
          <SignalReadingFlow
            workspaceId={currentWorkspace.id}
            conversationId={conversationId}
            onAdvance={() => void startGeneration()}
          />
        );
      }
      return (
        <OnboardingReadingAuto
          workspaceId={currentWorkspace.id}
          onAdvance={() => void startGeneration()}
        />
      );
    }
    return null;
  }

  if (screen === "processing" && !conversationId) return null;

  if (screen === "processing" && conversationId) {
    return (
      <OnboardingProcessing
        conversationId={conversationId}
        workspaceId={currentWorkspace?.id}
        elapsedSeconds={elapsed}
        onComplete={(draft, isFallback) => {
          if (currentWorkspace?.id) {
            queryClient.setQueryData(
              ["onboarding-draft", currentWorkspace.id, user.id],
              { draft },
            );
          }
          setGenerationFallback(isFallback);
          void refreshWorkspaces();
          setScreen("success");
          // Terminal transition - clear the in-progress session so a later fresh
          // onboarding doesn't rehydrate a stale conversation.
          try {
            sessionStorage.removeItem(SESSION_KEY);
          } catch {
            /* non-fatal */
          }
        }}
        onTransportError={() => {
          // The stream never opened, or dropped before the draft arrived.
          rewindWithLine(onboardingCopy.conversation.errors.draftFailed);
        }}
        onApplicationError={(code) => {
          // The server said why. Its state may be partial, so no retry here:
          // an automatic one would spend twice or race the cleanup.
          posthog.capture("onboarding_streaming_application_error", { code });
          rewindWithLine(
            code === "refine_failed"
              ? "I couldn't apply that edit. Your draft is unchanged. Try naming one Key Result and its new target."
              : code === "ai_not_configured"
              ? aiNotConfiguredLine
              : code === "trial_ended" || code === "TRIAL_ENDED"
                ? "This workspace is read-only. An owner or admin can choose Team or Business in Billing. Unpaid workspaces may be deleted at least 90 days after the trial or plan ends."
                : "I hit a snag drafting your strategy. Want me to try again? (Code: " + code + ")",
          );
        }}
      />
    );
  }

  if (screen === "success") {
    // Loading state covers two cases: (1) initial fetch on a fresh tab where
    // the cache is cold, (2) post-discard refetch. The stream's complete event
    // seeds the cache, so the post-completion path skips this entirely.
    if (draftLoading || !draft) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: tokens.bg.canvas,
            color: tokens.fg.muted,
          }}
        >
          Loading your draft…
        </div>
      );
    }
    return (
      <OnboardingSuccess
        draft={draft}
        elapsedSeconds={elapsed}
        isFallback={generationFallback}
        isCommitting={isCommitting}
        isDiscarding={isDiscarding}
        onCommit={handleCommit}
        onDiscard={handleDiscard}
        onRefine={handleRefine}
      />
    );
  }

  return (
    <>
      {JoinRequestOffer && <JoinRequestOffer />}
      <OnboardingConversation
        review={draft}
        onReturn={() => { setPendingRefinement(false); setScreen("success"); }}
        selfHosted={selfHosted}
        messages={messages}
        extractedState={extractedState}
        inputValue={inputValue}
        onInputChange={setInputValue}
        onSend={onSend}
        onChipClick={onChipClick}
        chips={chips.map((c) => ({ label: c.label }))}
        isTyping={isTyping}
        onUseSampleData={onboardingConfig?.sampleDataAvailable ? handleUseSampleData : undefined}
        isCreatingSampleData={isCreatingSampleData}
        aiNotConfigured={selfHosted && onboardingConfig?.aiConfigured === false}
      />
    </>
  );
}
