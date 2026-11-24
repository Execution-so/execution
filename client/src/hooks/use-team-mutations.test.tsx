import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import {
  useCreateTeam,
  useUpdateTeam,
  useDeleteTeam,
  type Team,
} from "./use-api";
import type { ReactNode } from "react";

// C-1c backlog (Task 6 of C closure pass): the 3 team mutation hooks gained
// onMutate / onError / onSettled patterns. These tests prove the optimistic
// shape of the cache before the mutation resolves AND that the cache snaps
// back on failure. Pattern mirrors use-workspace-member-mutations.test.tsx.

const baseTeam = {
  workspaceId: "ws1",
  parentTeamId: null,
  description: null,
  orderIndex: 0,
  isDefault: false,
  memberCount: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const seededTeam: Team = { ...baseTeam, id: "t1", name: "Engineering", color: "#10b981" };

function primedClient() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["/api/workspaces/ws1/teams"], { teams: [seededTeam] });
  return qc;
}

describe("team mutation hooks — optimistic UI", () => {
  // ── useCreateTeam ──

  it("useCreateTeam optimistically prepends a temp team to the cache", async () => {
    const qc = primedClient();
    server.use(
      http.post("/api/workspaces/:wsId/teams", () =>
        HttpResponse.json({ success: true, data: { team: { id: "t-new", name: "Marketing" } } }),
      ),
    );
    const { result } = renderHook(() => useCreateTeam("ws1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });

    // Fire mutation — cache should optimistically include the new team during the
    // promise window even before the server resolves.
    const promise = result.current.mutateAsync({ name: "Marketing" });
    await waitFor(() => {
      const cached = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      const names = cached?.teams.map((t) => t.name) ?? [];
      expect(names).toContain("Marketing");
    });
    await promise;
  });

  it("useCreateTeam rolls back the cache on 500", async () => {
    const qc = primedClient();
    server.use(
      http.post("/api/workspaces/:wsId/teams", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderHook(() => useCreateTeam("ws1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await expect(result.current.mutateAsync({ name: "Marketing" })).rejects.toBeTruthy();
    await waitFor(() => {
      const cached = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      expect(cached?.teams.map((t) => t.id)).toEqual(["t1"]);
    });
  });

  // ── useUpdateTeam ──

  it("useUpdateTeam optimistically merges the patch into list + detail cache", async () => {
    const qc = primedClient();
    qc.setQueryData(["/api/workspaces/ws1/teams/t1"], {
      team: seededTeam,
      members: [],
    });
    server.use(
      http.patch("/api/workspaces/:wsId/teams/:teamId", () =>
        HttpResponse.json({ success: true, data: { team: { ...seededTeam, name: "Eng" } } }),
      ),
    );
    const { result } = renderHook(() => useUpdateTeam("ws1", "t1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });

    const promise = result.current.mutateAsync({ name: "Eng" });
    await waitFor(() => {
      const list = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      const detail = qc.getQueryData<{ team: Team }>(["/api/workspaces/ws1/teams/t1"]);
      expect(list?.teams[0].name).toBe("Eng");
      expect(detail?.team.name).toBe("Eng");
    });
    await promise;
  });

  it("useUpdateTeam rolls back both list + detail cache on 500", async () => {
    const qc = primedClient();
    qc.setQueryData(["/api/workspaces/ws1/teams/t1"], {
      team: seededTeam,
      members: [],
    });
    server.use(
      http.patch("/api/workspaces/:wsId/teams/:teamId", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderHook(() => useUpdateTeam("ws1", "t1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await expect(result.current.mutateAsync({ name: "Eng" })).rejects.toBeTruthy();
    await waitFor(() => {
      const list = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      const detail = qc.getQueryData<{ team: Team }>(["/api/workspaces/ws1/teams/t1"]);
      expect(list?.teams[0].name).toBe("Engineering");
      expect(detail?.team.name).toBe("Engineering");
    });
  });

  // ── useDeleteTeam ──

  it("useDeleteTeam optimistically removes the team from the cache", async () => {
    const qc = primedClient();
    server.use(
      http.delete("/api/workspaces/:wsId/teams/:teamId", () =>
        HttpResponse.json({ success: true }),
      ),
    );
    const { result } = renderHook(() => useDeleteTeam("ws1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });

    const promise = result.current.mutateAsync("t1");
    await waitFor(() => {
      const cached = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      expect(cached?.teams).toEqual([]);
    });
    await promise;
  });

  it("useDeleteTeam restores the team on 500", async () => {
    const qc = primedClient();
    server.use(
      http.delete("/api/workspaces/:wsId/teams/:teamId", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderHook(() => useDeleteTeam("ws1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await expect(result.current.mutateAsync("t1")).rejects.toBeTruthy();
    await waitFor(() => {
      const cached = qc.getQueryData<{ teams: Team[] }>(["/api/workspaces/ws1/teams"]);
      expect(cached?.teams.map((t) => t.id)).toEqual(["t1"]);
    });
  });
});
