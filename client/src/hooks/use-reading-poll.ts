import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import type { ReadingStatusWire } from "@shared/onboarding-reading";

const POLL_MS = 2000;
const BUDGET_MS = 75_000;

function headers(token: string | null, workspaceId: string): Record<string, string> {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    "x-workspace-id": workspaceId,
    "Content-Type": "application/json",
  };
}

/**
 * Kicks the reading run on mount + polls status every 2s up to a 75s budget.
 * On budget exhaustion (server never reported `done` within 75s) the hook sets
 * `timedOut` so the returned `viewIsDone` flips true - the screen renders the
 * completion (or degraded, if totalDataPoints 0) state with the LAST-KNOWN status
 * instead of spinning forever (H7). Never throws to the caller.
 *
 * Returns `{ status, viewIsDone }`:
 *  - `viewIsDone` = the server said `done` OR the 75s budget tripped. The component
 *    keys its in-flight vs completion copy off `viewIsDone`, NOT `status.state`.
 */
export function useReadingPoll(workspaceId: string) {
  const { accessToken } = useAuth();
  const [status, setStatus] = useState<ReadingStatusWire | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const stoppedRef = useRef(false);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    let budget: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const clearTimers = () => {
      stoppedRef.current = true;
      if (interval) clearInterval(interval);
      if (budget) clearTimeout(budget);
    };
    // Server reported done → stop polling, no timeout banner.
    const stopDone = () => clearTimers();
    // 75s budget tripped → stop polling AND mark timedOut so the view renders completion.
    const stopBudget = () => {
      clearTimers();
      if (!cancelled) setTimedOut(true);
    };

    const poll = async () => {
      try {
        const res = await fetch(`/api/onboarding/reading/status`, { headers: headers(accessToken, workspaceId) });
        const json = await res.json();
        if (!cancelled && json?.data) {
          setStatus(json.data as ReadingStatusWire);
          if (json.data.state === "done") stopDone();
        }
      } catch {
        /* poll is best-effort */
      }
    };

    (async () => {
      try {
        const res = await fetch(`/api/onboarding/reading/start`, {
          method: "POST",
          headers: headers(accessToken, workspaceId),
        });
        const json = await res.json();
        if (!cancelled && json?.data) setStatus(json.data as ReadingStatusWire);
      } catch {
        /* start is best-effort */
      }
      if (cancelled || stoppedRef.current) return;
      // Kick an immediate status read so the view doesn't sit on the initial
      // `running` from /start for a full 2s before the first poll.
      void poll();
      if (cancelled || stoppedRef.current) return;
      interval = setInterval(poll, POLL_MS);
      budget = setTimeout(stopBudget, BUDGET_MS);
    })();

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
      if (budget) clearTimeout(budget);
    };
  }, [workspaceId, accessToken]);

  // done-equivalent: server said done OR the budget tripped.
  const viewIsDone = status?.state === "done" || timedOut;
  return { status, viewIsDone };
}
