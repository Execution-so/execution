import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server as mswServer } from "../test/msw-server";
import type { ReactNode } from "react";

// Mock the slot registry so this test is independent of Task 9's
// `sparkPath` additions. We define one slot with no sparkPath (exercises
// the "undefined for no sparkPath" branch) and one with a sparkPath
// (exercises the fetch branch).
vi.mock("@/components/dashboard/attention-slot-registry", () => ({
  ATTENTION_SLOT_REGISTRY: {
    drift: {
      key: "drift",
      // no sparkPath — exercises the "undefined for no sparkPath" branch
    },
    drift_score: {
      key: "drift_score",
      sparkPath: (wsId: string) =>
        `/workspaces/${wsId}/dashboard/metric-sparkline?metric=drift_score&days=14`,
    },
  },
}));

// SUT import MUST come after the vi.mock above so the mocked registry is
// used by the hook.
import {
  useDriftTrend,
  useAttentionSlotSeries,
} from "./use-dashboard-metrics";

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("useDriftTrend", () => {
  it("fetches trend payload", async () => {
    mswServer.use(
      http.get("/api/workspaces/:ws/dashboard/drift-trend", () =>
        HttpResponse.json({
          success: true,
          data: {
            series: [10, 30, 50],
            score: 50,
            severity: "MEDIUM",
            delta: 400,
            sampleCount: 3,
          },
        }),
      ),
    );
    const { result } = renderHook(() => useDriftTrend("ws-1", "7d"), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.data?.series).toEqual([10, 30, 50]),
    );
    expect(result.current.data?.severity).toBe("MEDIUM");
    expect(result.current.data?.score).toBe(50);
  });

  it("D1: handles null score+severity for inactive workspaces", async () => {
    mswServer.use(
      http.get("/api/workspaces/:ws/dashboard/drift-trend", () =>
        HttpResponse.json({
          success: true,
          data: {
            series: [],
            score: null,
            severity: null,
            delta: 0,
            sampleCount: 0,
          },
        }),
      ),
    );
    const { result } = renderHook(() => useDriftTrend("ws-1", "7d"), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.score).toBeNull();
    expect(result.current.data?.severity).toBeNull();
  });

  it("is disabled when workspaceId is null", async () => {
    const { result } = renderHook(() => useDriftTrend(null, "7d"), { wrapper });
    expect(result.current.isFetching).toBe(false);
  });
});

describe("useAttentionSlotSeries", () => {
  it("returns undefined for a slotKey with no sparkPath", async () => {
    const { result } = renderHook(
      () => useAttentionSlotSeries("ws-1", "drift"),
      { wrapper },
    );
    expect(result.current.data).toBeUndefined();
    expect(result.current.isFetching).toBe(false);
  });

  it("fetches series for a slotKey with sparkPath defined", async () => {
    mswServer.use(
      http.get("/api/workspaces/:ws/dashboard/metric-sparkline", () =>
        HttpResponse.json({ success: true, data: { series: [1, 2, 3] } }),
      ),
    );
    const { result } = renderHook(
      () => useAttentionSlotSeries("ws-1", "drift_score"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data?.series).toEqual([1, 2, 3]));
  });
});
