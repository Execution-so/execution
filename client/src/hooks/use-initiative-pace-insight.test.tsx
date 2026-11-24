import { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useInitiativePaceInsight } from "./use-initiative-pace-insight";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("useInitiativePaceInsight", () => {
  it("returns null when no insight exists", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/pulse-insights/by-entity", () =>
        HttpResponse.json({ data: null }),
      ),
    );
    localStorage.setItem("accessToken", "test-token");
    const { result } = renderHook(() => useInitiativePaceInsight("ws1", "init1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data).toBe(null));
  });

  it("returns the insight payload when it exists", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/pulse-insights/by-entity", () =>
        HttpResponse.json({
          data: { id: "i1", title: "No check-in for 11 days", body: "draft?" },
        }),
      ),
    );
    localStorage.setItem("accessToken", "test-token");
    const { result } = renderHook(() => useInitiativePaceInsight("ws1", "init1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data?.title).toMatch(/check-in/));
  });

  it("is disabled when workspaceId or initiativeId is null", () => {
    localStorage.setItem("accessToken", "test-token");
    const { result } = renderHook(() => useInitiativePaceInsight(null, "init1"), {
      wrapper: makeWrapper(),
    });
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });
});
