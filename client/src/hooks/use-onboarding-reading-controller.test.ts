import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { useOnboardingReadingController } from "./use-onboarding-reading-controller";
import type { ReadingStatusWire } from "@shared/onboarding-reading";
import type { SignalStatusWire } from "@shared/onboarding-signals";

// Stable auth mock — both inner hooks call useAuth().
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ accessToken: "tok-test" }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import type { AgenticRead } from "@shared/onboarding-signals";

// ─── Fixture data ──────────────────────────────────────────────────────────
const READING_RUNNING: ReadingStatusWire = {
  state: "running",
  sources: [],
  totalDataPoints: 0,
  sourceCount: 0,
};
const READING_DONE: ReadingStatusWire = {
  state: "done",
  sources: [],
  totalDataPoints: 5,
  sourceCount: 2,
};
const SIGNAL_RUNNING: SignalStatusWire = { status: "running", cards: [] };
const SIGNAL_DONE_WITH: SignalStatusWire = {
  status: "done-with-signals",
  cards: [{ type: "signal", sourceLabel: "Linear", prose: "3 closed issues" }],
};
const SIGNAL_DONE_EMPTY: SignalStatusWire = { status: "done-empty", cards: [] };

const AGENTIC_READ_FIXTURE: AgenticRead = {
  tool: "posthog",
  metricKey: "wau",
  label: "Weekly active users",
  value: 1234,
  unit: "count",
};
const SIGNAL_DONE_EMPTY_WITH_READS: SignalStatusWire = {
  status: "done-empty",
  cards: [],
  agenticReads: [AGENTIC_READ_FIXTURE],
};

const WS_ID = "ws-ctrl";
const CONV_ID = "conv-ctrl";

// ─── Helpers ───────────────────────────────────────────────────────────────
function mockReadingEndpoints(
  startStatus: ReadingStatusWire = READING_RUNNING,
  pollStatuses: ReadingStatusWire[] = [READING_RUNNING, READING_DONE],
) {
  let pollCount = 0;
  server.use(
    http.post("/api/onboarding/reading/start", () =>
      HttpResponse.json({ success: true, data: startStatus }),
    ),
    http.get("/api/onboarding/reading/status", () => {
      const s = pollStatuses[Math.min(pollCount, pollStatuses.length - 1)];
      pollCount++;
      return HttpResponse.json({ success: true, data: s });
    }),
  );
}

function mockSignalEndpoints(
  startStatus: SignalStatusWire = SIGNAL_RUNNING,
  pollStatuses: SignalStatusWire[] = [SIGNAL_RUNNING, SIGNAL_DONE_WITH],
) {
  let pollCount = 0;
  server.use(
    http.post("/api/onboarding/signals/start", () =>
      HttpResponse.json({ success: true, data: startStatus }),
    ),
    http.get("/api/onboarding/signals/status", () => {
      const s = pollStatuses[Math.min(pollCount, pollStatuses.length - 1)];
      pollCount++;
      return HttpResponse.json({ success: true, data: s });
    }),
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Tests: flag OFF (signalEngineEnabled !== true)
// ──────────────────────────────────────────────────────────────────────────────

describe("useOnboardingReadingController — flag OFF", () => {
  it("phase is 'running' while reading is not done", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_RUNNING]);

    // Signal start endpoint must NOT be hit.
    let signalStartHit = false;
    server.use(
      http.post("/api/onboarding/signals/start", () => {
        signalStartHit = true;
        return HttpResponse.json({ success: true, data: SIGNAL_RUNNING });
      }),
    );

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: false,
      }),
    );

    // Give time for async effects to run.
    await waitFor(() => expect(result.current.readingStatus).not.toBeNull(), { timeout: 5000 });

    expect(result.current.phase).toBe("running");
    expect(signalStartHit).toBe(false);
  });

  it("phase is 'advance' once reading reaches done state", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_DONE]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: false,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("advance"), { timeout: 8000 });
    expect(result.current.signalStatus).toBeNull();
  });

  it("phase is 'advance' when signalEngineEnabled is undefined (default off)", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_DONE]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: undefined,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("advance"), { timeout: 8000 });
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Tests: flag ON (signalEngineEnabled === true)
// ──────────────────────────────────────────────────────────────────────────────

describe("useOnboardingReadingController — flag ON, done-with-signals", () => {
  it("phase becomes 'signals' when signal engine settles with cards", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_RUNNING]);
    mockSignalEndpoints(SIGNAL_RUNNING, [SIGNAL_RUNNING, SIGNAL_DONE_WITH]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: true,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("signals"), { timeout: 10000 });
    expect(result.current.signalStatus?.status).toBe("done-with-signals");
    expect(result.current.signalStatus?.cards).toHaveLength(1);
  });
});

describe("useOnboardingReadingController — flag ON, done-empty", () => {
  it("phase becomes 'advance' when signal engine settles with no cards", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_RUNNING]);
    mockSignalEndpoints(SIGNAL_RUNNING, [SIGNAL_DONE_EMPTY]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: true,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("advance"), { timeout: 10000 });
    expect(result.current.signalStatus?.status).toBe("done-empty");
  });
});

describe("useOnboardingReadingController — flag ON, budget cap", () => {
  it("phase becomes 'advance' when signal cap trips (settled=true but status still running)", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_RUNNING]);
    // Keep signals perpetually "running" — let the tiny budget cap settle it.
    mockSignalEndpoints(SIGNAL_RUNNING, [SIGNAL_RUNNING]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: true,
        // Pass a tiny budget through the controller's opts to avoid 90s wait.
        signalBudgetMs: 50,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("advance"), { timeout: 5000 });
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Tests: C1 — done-empty but agenticReads non-empty → phase should be "signals"
// ──────────────────────────────────────────────────────────────────────────────

describe("useOnboardingReadingController — flag ON, C1 (done-empty + agenticReads)", () => {
  it("phase is 'signals' when status is done-empty but agenticReads is non-empty", async () => {
    mockReadingEndpoints(READING_RUNNING, [READING_RUNNING]);
    mockSignalEndpoints(SIGNAL_RUNNING, [SIGNAL_DONE_EMPTY_WITH_READS]);

    const { result } = renderHook(() =>
      useOnboardingReadingController({
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        signalEngineEnabled: true,
      }),
    );

    await waitFor(() => expect(result.current.phase).toBe("signals"), { timeout: 10000 });
    expect(result.current.signalStatus?.status).toBe("done-empty");
    expect(result.current.signalStatus?.agenticReads).toHaveLength(1);
  });
});
