import { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useStrategyCommits } from "./use-strategy-commits";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const sampleCommits = {
  commits: [
    {
      id: "audit-1",
      sha: "abc123",
      when: "2026-05-11T08:00:00.000Z",
      author: { id: "u1", name: "Alex", isPace: false },
      title: "Added new KR",
      diff: "+1 key result",
    },
  ],
};

describe("useStrategyCommits", () => {
  it("fetches and returns commit rows", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/strategy-commits",
        () => HttpResponse.json({ success: true, data: sampleCommits }),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useStrategyCommits({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.commits).toHaveLength(1);
    expect(result.current.data?.commits[0].sha).toBe("abc123");
  });

  it("is disabled when workspaceId is null", () => {
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useStrategyCommits({ workspaceId: null }),
      { wrapper: makeWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("forwards `limit` as a query param", async () => {
    let capturedUrl = "";
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/strategy-commits",
        ({ request }) => {
          capturedUrl = request.url;
          return HttpResponse.json({
            success: true,
            data: { commits: [] },
          });
        },
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useStrategyCommits({ workspaceId: "ws-1", limit: 20 }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(capturedUrl).toContain("limit=20");
  });

  it("surfaces failure on success:false", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/strategy-commits",
        () =>
          HttpResponse.json(
            { success: false, error: "fail" },
            { status: 500 },
          ),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => useStrategyCommits({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
