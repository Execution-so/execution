import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { useSignalsPoll } from "./use-signals-poll";
import type { SignalStatusWire } from "@shared/onboarding-signals";

// Provide a stable accessToken for the hook's useAuth() call.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ accessToken: "tok-test" }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const RUNNING_STATUS: SignalStatusWire = { status: "running", cards: [] };
const DONE_WITH_SIGNALS: SignalStatusWire = {
  status: "done-with-signals",
  cards: [{ type: "signal", sourceLabel: "Linear", prose: "3 issues closed last week" }],
};
const DONE_EMPTY: SignalStatusWire = { status: "done-empty", cards: [] };

const WS_ID = "ws-1";
const CONV_ID = "conv-abc";

// Register always-on handlers for the two signal endpoints.
function mockStartOK(status: SignalStatusWire = RUNNING_STATUS) {
  server.use(
    http.post("/api/onboarding/signals/start", () =>
      HttpResponse.json({ success: true, data: status }),
    ),
  );
}

function mockStatusSequence(sequence: SignalStatusWire[]) {
  let callCount = 0;
  server.use(
    http.get("/api/onboarding/signals/status", () => {
      const s = sequence[Math.min(callCount, sequence.length - 1)];
      callCount++;
      return HttpResponse.json({ success: true, data: s });
    }),
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────────────────

describe("useSignalsPoll — disabled / no conversationId", () => {
  it("never fetches when enabled=false; returns { signalStatus: null, settled: false }", async () => {
    let startHit = false;
    server.use(
      http.post("/api/onboarding/signals/start", () => {
        startHit = true;
        return HttpResponse.json({ success: true, data: RUNNING_STATUS });
      }),
    );

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID, { enabled: false }),
    );

    // Give async effects time to fire (they shouldn't).
    await new Promise((r) => setTimeout(r, 30));

    expect(startHit).toBe(false);
    expect(result.current.signalStatus).toBeNull();
    expect(result.current.settled).toBe(false);
  });

  it("never fetches when conversationId is null; returns { signalStatus: null, settled: false }", async () => {
    let startHit = false;
    server.use(
      http.post("/api/onboarding/signals/start", () => {
        startHit = true;
        return HttpResponse.json({ success: true, data: RUNNING_STATUS });
      }),
    );

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, null),
    );

    await new Promise((r) => setTimeout(r, 30));

    expect(startHit).toBe(false);
    expect(result.current.signalStatus).toBeNull();
    expect(result.current.settled).toBe(false);
  });
});

describe("useSignalsPoll — happy path: done-with-signals", () => {
  it("POSTs start then polls; settled=true when status is done-with-signals", async () => {
    mockStartOK(RUNNING_STATUS);
    mockStatusSequence([RUNNING_STATUS, DONE_WITH_SIGNALS]);

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID),
    );

    await waitFor(() => {
      expect(result.current.signalStatus?.status).toBe("done-with-signals");
      expect(result.current.settled).toBe(true);
    }, { timeout: 8000 });

    expect(result.current.signalStatus?.cards).toHaveLength(1);
    expect(result.current.signalStatus?.cards[0].sourceLabel).toBe("Linear");
  });
});

describe("useSignalsPoll — happy path: done-empty", () => {
  it("settled=true and signalStatus.status === done-empty", async () => {
    mockStartOK(RUNNING_STATUS);
    mockStatusSequence([DONE_EMPTY]);

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID),
    );

    await waitFor(() => {
      expect(result.current.settled).toBe(true);
      expect(result.current.signalStatus?.status).toBe("done-empty");
    }, { timeout: 8000 });
  });
});

describe("useSignalsPoll — start returns terminal status immediately", () => {
  it("settles directly from /start (with cards) without ever needing the status poll", async () => {
    // /start itself returns done-with-signals; no status GET should be required.
    mockStartOK(DONE_WITH_SIGNALS);
    let statusHit = false;
    server.use(
      http.get("/api/onboarding/signals/status", () => {
        statusHit = true;
        return HttpResponse.json({ success: true, data: DONE_WITH_SIGNALS });
      }),
    );

    const { result } = renderHook(() => useSignalsPoll(WS_ID, CONV_ID));

    await waitFor(() => {
      expect(result.current.settled).toBe(true);
      expect(result.current.signalStatus?.status).toBe("done-with-signals");
    }, { timeout: 5000 });

    // The interval was never armed, so the status endpoint is never polled.
    expect(statusHit).toBe(false);
  });
});

describe("useSignalsPoll — budget cap via opts.budgetMs seam", () => {
  it("settled=true after cap trips even when server keeps returning running", async () => {
    // Use real timers + a tiny budgetMs seam to trigger the cap without waiting 90s.
    // MSW needs real fetch, so we avoid fake timers here — the hook's test-seam
    // opts.budgetMs lets us pass 80ms which fires well within the test timeout.
    mockStartOK(RUNNING_STATUS);
    mockStatusSequence([RUNNING_STATUS, RUNNING_STATUS, RUNNING_STATUS]);

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID, { budgetMs: 80 }),
    );

    await waitFor(() => {
      expect(result.current.settled).toBe(true);
    }, { timeout: 5000 });
  });
});

describe("useSignalsPoll — cleanup on unmount", () => {
  it("does not setState after unmount (no warnings)", async () => {
    mockStartOK(RUNNING_STATUS);
    mockStatusSequence([RUNNING_STATUS]);

    const { unmount } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID),
    );

    // Unmount before the first poll resolves.
    unmount();

    // Allow any pending async work to settle without blowing up.
    await new Promise((r) => setTimeout(r, 50));
  });
});

describe("useSignalsPoll — restart() re-trigger", () => {
  it("calling restart() after the initial run settles issues a 2nd POST /signals/start", async () => {
    let startCount = 0;
    server.use(
      http.post("/api/onboarding/signals/start", () => {
        startCount++;
        return HttpResponse.json({ success: true, data: DONE_EMPTY });
      }),
    );

    const { result } = renderHook(() =>
      useSignalsPoll(WS_ID, CONV_ID, { budgetMs: 5000 }),
    );

    // Wait for the initial run to settle.
    await waitFor(() => {
      expect(result.current.settled).toBe(true);
    }, { timeout: 5000 });

    expect(startCount).toBe(1);

    // Call restart() — the effect re-runs, re-POSTing /signals/start.
    act(() => {
      result.current.restart();
    });

    await waitFor(() => {
      expect(startCount).toBeGreaterThanOrEqual(2);
    }, { timeout: 5000 });
  });
});
