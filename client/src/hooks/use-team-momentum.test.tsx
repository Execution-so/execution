import { ReactNode } from "react";
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useTeamMomentum } from "./use-team-momentum";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const ALICE: import("./use-team-momentum").TeammateRow = {
  id: "u_a",
  name: "Alice",
  role: "LEAD",
  avatar: "#1",
  score: 75,
  delta: "+5",
  status: "on-track",
};

beforeEach(() => {
  // apiRequest reads localStorage for the auth token; set a dummy value so
  // the Authorization header is populated and MSW intercepts cleanly.
  localStorage.setItem("accessToken", "test-token");
});

describe("useTeamMomentum", () => {
  it("returns mates and totalCount on success", async () => {
    server.use(
      http.get("/api/workspaces/ws_1/teams/team_1/momentum", () =>
        HttpResponse.json({
          success: true,
          data: {
            mates: [ALICE],
            totalCount: 3,
          },
        }),
      ),
    );

    const { result } = renderHook(
      () => useTeamMomentum("ws_1", "team_1"),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.data?.mates).toHaveLength(1));
    expect(result.current.data?.mates[0].name).toBe("Alice");
    expect(result.current.data?.totalCount).toBe(3);
    expect(result.current.data?.degraded).toBeUndefined();
  });

  it("exposes degraded.sources from envelope when present", async () => {
    server.use(
      http.get("/api/workspaces/ws_1/teams/team_1/momentum", () =>
        HttpResponse.json({
          success: true,
          data: {
            mates: [],
            totalCount: 3,
            degraded: { sources: ["checkins"] },
          },
        }),
      ),
    );

    const { result } = renderHook(
      () => useTeamMomentum("ws_1", "team_1"),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.degraded?.sources).toEqual(["checkins"]);
    expect(result.current.data?.totalCount).toBe(3);
  });

  it("surfaces 403 as an error state", async () => {
    server.use(
      http.get("/api/workspaces/ws_1/teams/team_1/momentum", () =>
        HttpResponse.json(
          { success: false, error: "You don't have access" },
          { status: 403 },
        ),
      ),
    );

    const { result } = renderHook(
      () => useTeamMomentum("ws_1", "team_1"),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("returns isLoading=true while fetching", async () => {
    // Use a never-resolving handler so the hook stays in the loading state
    // for the entire assertion window.
    server.use(
      http.get("/api/workspaces/ws_1/teams/team_1/momentum", () =>
        new Promise(() => {
          // intentionally never resolves
        }),
      ),
    );

    const { result } = renderHook(
      () => useTeamMomentum("ws_1", "team_1"),
      { wrapper: makeWrapper() },
    );

    // React Query sets isLoading=true immediately when enabled + no cached data.
    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});
