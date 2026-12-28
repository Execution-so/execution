import { useCallback, useEffect, useRef, useState } from "react";
import posthog from "posthog-js";

export interface DraftSummary {
  planId: string;
  planName: string;
  timePeriodStart: string;
  timePeriodEnd: string;
  createdAt: string;
  focusArea: string;
  insight: string;
  objectives: any[];
  initiatives: any[];
}

export type StreamStatus = "idle" | "connecting" | "thinking" | "drafting" | "complete" | "error";

export interface UseOnboardingGenerationStreamArgs {
  conversationId: string | null;
  workspaceId: string | undefined;
  enabled: boolean;
}

export interface UseOnboardingGenerationStreamResult {
  status: StreamStatus;
  thinkingLines: string[];
  currentLine: string;
  isFallback: boolean;
  draft: DraftSummary | null;
  error: string | null;
  errorIsTransport: boolean;
  retry: () => void;
}

const DRAFTING_LINE = "Drafting your strategy…";

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("accessToken");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function useOnboardingGenerationStream(
  args: UseOnboardingGenerationStreamArgs,
): UseOnboardingGenerationStreamResult {
  const [status, setStatus] = useState<StreamStatus>("idle");
  const [thinkingLines, setThinkingLines] = useState<string[]>([]);
  const [currentLine, setCurrentLine] = useState<string>("");
  const [isFallback, setIsFallback] = useState<boolean>(false);
  const [draft, setDraft] = useState<DraftSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorIsTransport, setErrorIsTransport] = useState<boolean>(false);
  const [retryCounter, setRetryCounter] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  // Write-through ref: updated synchronously in every handler so back-to-back
  // __emit calls in tests see the current value without waiting for a render cycle.
  const currentLineRef = useRef<string>("");

  // Safety-net sync: keep ref in sync whenever React state catches up.
  useEffect(() => { currentLineRef.current = currentLine; }, [currentLine]);

  const closeStream = useCallback(() => {
    esRef.current?.close();
    esRef.current = null;
  }, []);

  const retry = useCallback(() => {
    closeStream();
    setStatus("idle");
    setThinkingLines([]);
    setCurrentLine("");
    currentLineRef.current = "";
    setError(null);
    setRetryCounter((c) => c + 1);
  }, [closeStream]);

  useEffect(() => {
    if (!args.enabled || !args.conversationId || !args.workspaceId) return;

    let cancelled = false;
    setStatus("connecting");
    setError(null);

    (async () => {
      try {
        const tokenRes = await fetch("/api/pulse/generate-okrs/stream/token", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            conversationId: args.conversationId,
            workspaceId: args.workspaceId,
          }),
        });
        if (!tokenRes.ok) {
          if (cancelled) return;
          const body = await tokenRes.json().catch(() => ({}));
          if (tokenRes.status === 402 || body?.code === "TRIAL_ENDED") {
            setErrorIsTransport(false);
            setStatus("error");
            setError("TRIAL_ENDED");
            return;
          }
          const msg = body?.error ?? `No stream token (${tokenRes.status})`;
          // No stream was opened, so nothing ran on the server.
          setErrorIsTransport(true);
          setStatus("error");
          setError(msg);
          return;
        }
        const { streamToken } = (await tokenRes.json()).data;
        if (cancelled) return;

        const es = new EventSource(
          `/api/pulse/generate-okrs/stream?token=${encodeURIComponent(streamToken)}`,
        );
        esRef.current = es;

        es.addEventListener("connected", () => {
          if (cancelled) return;
          posthog.capture("onboarding_streaming_connected");
          setStatus("thinking");
        });

        es.addEventListener("thinking", (ev) => {
          if (cancelled) return;
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            const delta: string = typeof data?.delta === "string" ? data.delta : "";
            if (!delta) return;
            // Write-through: update ref synchronously so consecutive events in
            // the same tick see the current accumulated value.
            const combined = currentLineRef.current + delta;
            const parts = combined.split("\n\n");
            if (parts.length === 1) {
              currentLineRef.current = combined;
              setCurrentLine(combined);
            } else {
              const full = parts.slice(0, -1).filter((p) => p.length > 0);
              const tail = parts[parts.length - 1];
              setThinkingLines((prev) => [...prev, ...full]);
              currentLineRef.current = tail;
              setCurrentLine(tail);
            }
          } catch {
            /* ignore malformed payload */
          }
        });

        es.addEventListener("drafting", () => {
          if (cancelled) return;
          posthog.capture("onboarding_streaming_drafting_recovery");
          // Capture trail synchronously before clearing - functional updaters
          // in React run during reconciliation, not immediately, so the ref
          // would already be cleared by the time the updater executes.
          const trail = currentLineRef.current.trim();
          setThinkingLines((prev) =>
            trail ? [...prev, trail, DRAFTING_LINE] : [...prev, DRAFTING_LINE],
          );
          currentLineRef.current = "";
          setCurrentLine("");
          setStatus("drafting");
        });

        es.addEventListener("complete", (ev) => {
          if (cancelled) return;
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            // Capture trail synchronously before clearing the ref (same reason
            // as drafting handler - functional updater executes later).
            const trail = currentLineRef.current;
            currentLineRef.current = "";
            setCurrentLine("");
            setThinkingLines((prev) => (trail ? [...prev, trail] : prev));
            setDraft(data.draft);
            setIsFallback(Boolean(data.isFallback));
            setStatus("complete");
          } catch {
            setStatus("error");
            setError("malformed_complete");
          } finally {
            closeStream();
          }
        });

        // D8 fix: distinguish application errors (SSE named `error` event with
        // JSON payload containing `code`) from transport errors (bare Event with
        // no data, fired by EventSource on network drop / server close / 401).
        // The caller words the two differently: an application error carries
        // the server's code, a transport error says only that no draft arrived.
        //
        // EventSource API has two error channels:
        //   1. Named SSE event "error" → arrives via addEventListener, carries data.
        //   2. Transport failure → fires via the onerror property (no data).
        // We wire both and use the presence/absence of a JSON `code` field to
        // tell them apart.
        const handleError = (ev: Event, isTransportHint: boolean) => {
          if (cancelled) return;
          let isTransport = isTransportHint;
          let code = "transport_error";
          try {
            const dataString = (ev as MessageEvent).data;
            if (dataString) {
              const data = JSON.parse(dataString);
              if (typeof data?.code === "string") {
                code = data.code;
                isTransport = false;
              }
            }
          } catch {
            /* parse error → stay in transport mode */
          }
          setStatus("error");
          setError(code);
          setErrorIsTransport(isTransport);
          closeStream();
        };

        // Named SSE "error" event (application error with JSON payload).
        es.addEventListener("error", (ev) => handleError(ev, false));
        // Transport-level error (network drop, server close, 401 on open).
        es.onerror = (ev) => handleError(ev, true);
      } catch (err: any) {
        if (cancelled) return;
        // The token request itself failed (offline, server down): same case,
        // as long as no stream was opened before the throw.
        setErrorIsTransport(esRef.current === null);
        setStatus("error");
        setError(err?.message || "fetch_failed");
      }
    })();

    return () => {
      cancelled = true;
      closeStream();
    };
  }, [args.enabled, args.conversationId, args.workspaceId, retryCounter, closeStream]);

  return { status, thinkingLines, currentLine, isFallback, draft, error, errorIsTransport, retry };
}
