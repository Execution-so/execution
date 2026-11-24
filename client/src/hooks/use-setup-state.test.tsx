import { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useSetupState } from "./use-setup-state";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("useSetupState", () => {
  it("returns the unwrapped setup state object", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/setup-state",
        () =>
          HttpResponse.json({
            success: true,
            data: {
              reviewedDrafts: true,
              createdTeam: true,
              invitedTeammates: false,
              connectedTools: false,
              isComplete: false,
            },
          }),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(() => useSetupState("ws-1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.reviewedDrafts).toBe(true);
    expect(result.current.data?.isComplete).toBe(false);
  });

  it("is disabled when workspaceId is null/undefined", () => {
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(() => useSetupState(null), {
      wrapper: makeWrapper(),
    });
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("surfaces failure when server returns success:false", async () => {
    server.use(
      http.get(
        "/api/workspaces/:workspaceId/dashboard/setup-state",
        () =>
          HttpResponse.json(
            { success: false, error: "oops" },
            { status: 500 },
          ),
      ),
    );
    localStorage.setItem("accessToken", "t");
    const { result } = renderHook(() => useSetupState("ws-1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
