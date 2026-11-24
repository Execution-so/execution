import { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useActivityHeatmap } from "./use-activity-heatmap";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const sampleHeatmap = {
  rows: [
    { name: "Strategy", cells: [0, 1, 2, 0, 0, 0, 0] },
    { name: "OKR check-ins", cells: [0, 0, 0, 0, 1, 0, 0] },
    { name: "PR merges", cells: [0, 0, 0, 0, 0, 0, 0] },
    { name: "Decisions", cells: [0, 0, 0, 0, 0, 0, 0] },
  ],
  windowStart: "2026-05-05T00:00:00.000Z",
  windowEnd: "2026-05-11T23:59:59.999Z",
};

describe("useActivityHeatmap", () => {
  it("fetches and returns the heatmap data", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/activity-heatmap",
        () => HttpResponse.json({ success: true, data: sampleHeatmap }),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useActivityHeatmap({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.rows).toHaveLength(4);
  });

  it("is disabled when workspaceId is null", () => {
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useActivityHeatmap({ workspaceId: null }),
      { wrapper: makeWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("forwards `days` as a query param", async () => {
    let capturedUrl = "";
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/activity-heatmap",
        ({ request }) => {
          capturedUrl = request.url;
          return HttpResponse.json({ success: true, data: sampleHeatmap });
        },
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useActivityHeatmap({ workspaceId: "ws-1", days: 30 }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(capturedUrl).toContain("days=30");
  });

  it("surfaces failure when server returns success:false", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/activity-heatmap",
        () =>
          HttpResponse.json(
            { success: false, error: "fail" },
            { status: 500 },
          ),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useActivityHeatmap({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
