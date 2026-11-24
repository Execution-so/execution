import { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as rq from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { usePaceNudges } from "./use-pace-nudges";

// vi.spyOn can't redefine a live ESM named export (module namespace is not
// configurable) - vi.mock's importOriginal + a vi.fn wrapper is the standard
// vitest workaround for spying on a library's own hook while keeping its
// real behaviour (see https://vitest.dev/guide/browser/#limitations).
vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return { ...actual, useQuery: vi.fn(actual.useQuery) };
});

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const sampleNudges = {
  nudges: [
    {
      id: "f1",
      text: "KR 1 hasn't moved in 14 days",
      severity: "red",
      entityType: "driftFinding",
      entityId: "f1",
      teamId: null,
      when: "3h ago",
      createdAt: "2026-05-11T10:00:00.000Z",
    },
  ],
};

describe("usePaceNudges", () => {
  it("fetches and returns the unwrapped data array", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/pace-nudges",
        () => HttpResponse.json({ success: true, data: sampleNudges }),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => usePaceNudges({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.nudges).toHaveLength(1);
    expect(result.current.data?.nudges[0].id).toBe("f1");
  });

  it("is disabled when workspaceId is null/undefined", () => {
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => usePaceNudges({ workspaceId: null }),
      { wrapper: makeWrapper() },
    );
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("propagates failure when server returns success:false", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/pace-nudges",
        () =>
          HttpResponse.json({ success: false, error: "boom" }, { status: 500 }),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () => usePaceNudges({ workspaceId: "ws-1" }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("appends teamId/userId to the URL when provided", async () => {
    let capturedUrl = "";
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/pace-nudges",
        ({ request }) => {
          capturedUrl = request.url;
          return HttpResponse.json({ success: true, data: { nudges: [] } });
        },
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(
      () =>
        usePaceNudges({
          workspaceId: "ws-1",
          teamId: "team-9",
          userId: "user-7",
        }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(capturedUrl).toContain("teamId=team-9");
    expect(capturedUrl).toContain("userId=user-7");
  });

  it("honours a caller staleTime (E9)", async () => {
    renderHook(() => usePaceNudges({ workspaceId: "w1", staleTime: 300_000 }), {
      wrapper: makeWrapper(),
    });
    expect(rq.useQuery).toHaveBeenCalledWith(
      expect.objectContaining({ staleTime: 300_000 }),
    );
  });
});
