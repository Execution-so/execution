import { describe, it, expect } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import type { ReactNode } from "react";
import { useCreateWorkspace, useMyTeams, useTeamDashboardBreakdown, useVelocityHistory } from "./use-api";

function wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

// fails_when=a workspace route hook hands its caller the { success, data } envelope instead of data.
describe("workspace route hooks read the envelope", () => {
  it("my teams, team breakdown, velocity history and create workspace return data", async () => {
    const teams = [{ id: "t1", name: "Company", color: null, isDefault: true }];
    const breakdown = { teams: [], pathways: [] };
    const snapshots = [{ id: "s1" }];
    server.use(
      http.get("/api/workspaces/ws-1/me/teams", () => HttpResponse.json({ success: true, data: { teams } })),
      http.get("/api/workspaces/ws-1/dashboard/team-breakdown", () => HttpResponse.json({ success: true, data: breakdown })),
      http.get("/api/workspaces/ws-1/velocity", () => HttpResponse.json({ success: true, data: { snapshots } })),
      http.post("/api/workspaces", () => HttpResponse.json({ success: true, data: { workspace: { id: "ws-2" } } }, { status: 201 })),
    );

    const mine = renderHook(() => useMyTeams("ws-1"), { wrapper: wrap });
    await waitFor(() => expect(mine.result.current.data).toEqual({ teams }));

    const split = renderHook(() => useTeamDashboardBreakdown("ws-1"), { wrapper: wrap });
    await waitFor(() => expect(split.result.current.data).toEqual(breakdown));

    const history = renderHook(() => useVelocityHistory("ws-1"), { wrapper: wrap });
    await waitFor(() => expect(history.result.current.data).toEqual({ snapshots }));

    const create = renderHook(() => useCreateWorkspace(), { wrapper: wrap });
    let created: unknown;
    await act(async () => {
      created = await create.result.current.mutateAsync({ name: "Second" });
    });
    expect(created).toEqual({ workspace: { id: "ws-2" } });
  });
});
