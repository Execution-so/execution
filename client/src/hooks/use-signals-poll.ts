import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import type { SignalStatusWire } from "@shared/onboarding-signals";

const POLL_MS = 2000;
/** 90s budget - engine's ~80s read+narration ceiling (§10 Q8 TUNING input). */
export const SIGNAL_BUDGET_MS = 90_000;

function headers(token: string | null, workspaceId: string): Record<string, string> {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    "x-workspace-id": workspaceId,
    "Content-Type": "application/json",
  };
}

interface UseSignalsPollOpts {
  /** When false (default true) the hook does nothing and returns the idle shape. */
  enabled?: boolean;
  /**
   * Override the 90s budget cap - exposed as a TEST SEAM so tests can pass a
   * tiny value (e.g. 50ms) instead of using fake timers to advance 90 seconds.
   * Production code should always omit this (defaults to SIGNAL_BUDGET_MS).
   */
  budgetMs?: number;
}

/**
 * Kicks the signal run on mount and polls status every 2s up to a budget cap.
 *
 * Only runs when `opts.enabled !== false` AND `conversationId` is non-null.
 * When disabled / no conversationId returns `{ signalStatus: null, settled: false }`
 * and does NOT fetch.
 *
 * Returns:
 *  - `signalStatus` - last-known SignalStatusWire (null while initializing).
 *  - `settled` - true when the server reported a terminal status
 *    ("done-with-signals" | "done-empty") OR the budget cap tripped.
 *    A null signalStatus is never settled unless the cap tripped.
 *
 * Never throws to the caller - all fetches are best-effort try/catch.
 */
export function useSignalsPoll(
  workspaceId: string,
  conversationId: string | null,
  opts: UseSignalsPollOpts = {},
) {
  const { accessToken } = useAuth();
  const { enabled = true, budgetMs = SIGNAL_BUDGET_MS } = opts;

  const [signalStatus, setSignalStatus] = useState<SignalStatusWire | null>(null);
  const [capped, setCapped] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);
  const stoppedRef = useRef(false);

  // Reset state when the key deps change so a re-enable gets a fresh run.
  const enabledAndReady = enabled !== false && conversationId !== null;

  useEffect(() => {
    if (!enabledAndReady) {
      // Wipe any stale state from a prior enabled run.
      setSignalStatus(null);
      setCapped(false);
      return;
    }

    let interval: ReturnType<typeof setInterval> | null = null;
    let budget: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    stoppedRef.current = false;
    // Reset run state at the start of EVERY enabled run (symmetric with the
    // disable branch). Without this, a dep change after the cap tripped (e.g. an
    // accessToken refresh mid-run) would carry `capped=true` into the new run,
    // making `settled` read true before the fresh run has fetched anything.
    setCapped(false);
    setSignalStatus(null);

    const clearTimers = () => {
      stoppedRef.current = true;
      if (interval) clearInterval(interval);
      if (budget) clearTimeout(budget);
    };

    // Server reported a terminal status → stop polling.
    const stopDone = () => clearTimers();

    // Budget cap tripped → stop polling and mark capped so `settled` flips true.
    const stopCap = () => {
      clearTimers();
      if (!cancelled) setCapped(true);
    };

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/onboarding/signals/status?conversationId=${encodeURIComponent(conversationId!)}`,
          { headers: headers(accessToken, workspaceId) },
        );
        const json = await res.json();
        if (!cancelled && json?.data) {
          setSignalStatus(json.data as SignalStatusWire);
          if (json.data.status !== "running") stopDone();
        }
      } catch {
        /* poll is best-effort */
      }
    };

    (async () => {
      // POST /api/onboarding/signals/start
      try {
        const res = await fetch(`/api/onboarding/signals/start`, {
          method: "POST",
          headers: headers(accessToken, workspaceId),
          body: JSON.stringify({ conversationId }),
        });
        const json = await res.json();
        if (!cancelled && json?.data) {
          setSignalStatus(json.data as SignalStatusWire);
          // If start already returned a terminal status, stop immediately.
          if (json.data.status !== "running") {
            clearTimers();
            return;
          }
        }
      } catch {
        /* start is best-effort */
      }

      if (cancelled || stoppedRef.current) return;

      // Immediate poll - don't wait the first 2s interval.
      void poll();
      if (cancelled || stoppedRef.current) return;

      interval = setInterval(poll, POLL_MS);
      budget = setTimeout(stopCap, budgetMs);
    })();

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
      if (budget) clearTimeout(budget);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, conversationId, accessToken, enabled, budgetMs, restartNonce]);

  // settled = server said terminal status OR the cap fired.
  // null signalStatus is NOT settled unless capped.
  const settled =
    capped ||
    (signalStatus !== null && signalStatus.status !== "running");

  const restart = () => setRestartNonce((n) => n + 1);

  return { signalStatus, settled, restart };
}
