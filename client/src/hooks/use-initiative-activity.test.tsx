import { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw-server";
import { useInitiativeActivity } from "./use-initiative-activity";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("useInitiativeActivity", () => {
  it("fetches strategy events for the given initiative", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/strategy-graph/events/timeline/:entityId",
        ({ params }) =>
          HttpResponse.json({
            data: [{ id: "e1", eventType: "status_changed", entityId: params.entityId }],
          }),
      ),
    );
    localStorage.setItem("accessToken", "test-token");
    const { result } = renderHook(() => useInitiativeActivity("ws1", "init1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
  });

  it("is disabled when workspaceId or initiativeId is null", () => {
    localStorage.setItem("accessToken", "test-token");
    const { result } = renderHook(() => useInitiativeActivity(null, "init1"), {
      wrapper: makeWrapper(),
    });
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });
});
