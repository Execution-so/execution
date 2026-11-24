import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import {
  useUpdateWorkspaceMemberRole,
  useRemoveWorkspaceMember,
  useRevokeWorkspaceInvitation,
} from "./use-api";
import type { ReactNode } from "react";

// Note: rollback tests at the bottom of this file build their own QueryClient
// per test (so we can prime + observe the cache deterministically). The shared
// `wrapper` below is only used by the happy-path tests.

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("workspace member mutation hooks", () => {
  it("useUpdateWorkspaceMemberRole PATCHes role and returns success", async () => {
    let body: unknown;
    server.use(
      http.patch("/api/workspaces/:wsId/members/:userId", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, data: { member: { userId: "u1", role: "viewer" } } });
      }),
    );

    const { result } = renderHook(() => useUpdateWorkspaceMemberRole("ws1"), { wrapper });
    await result.current.mutateAsync({ userId: "u1", role: "viewer" });
    expect(body).toEqual({ role: "viewer" });
  });

  it("useRemoveWorkspaceMember DELETEs", async () => {
    let called = false;
    server.use(
      http.delete("/api/workspaces/:wsId/members/:userId", () => {
        called = true;
        return HttpResponse.json({ success: true });
      }),
    );

    const { result } = renderHook(() => useRemoveWorkspaceMember("ws1"), { wrapper });
    await result.current.mutateAsync("u1");
    expect(called).toBe(true);
  });

  it("useRevokeWorkspaceInvitation DELETEs and surfaces 410 as a thrown error", async () => {
    server.use(
      http.delete("/api/workspaces/:wsId/invitations/:id", () =>
        HttpResponse.json({ success: false, error: "Invitation has already been accepted" }, { status: 410 }),
      ),
    );

    const { result } = renderHook(() => useRevokeWorkspaceInvitation("ws1"), { wrapper });
    await expect(result.current.mutateAsync("inv1")).rejects.toThrow(/already been accepted/);
  });

  // ── Eng-review Step-0 finding 2: optimistic UI rollback paths ──
  // These three tests verify that on error, the React Query cache snaps back to
  // its pre-mutation state. Without them, an onError swap would silently leave
  // the user looking at "Editor" while the server still has them as "Admin."

  it("useUpdateWorkspaceMemberRole rolls back the cache on 500", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["/api/workspaces/ws1/members"], { members: [{ userId: "u1", role: "admin" }] });
    server.use(
      http.patch("/api/workspaces/:wsId/members/:userId", () =>
        HttpResponse.json({ success: false, error: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderHook(() => useUpdateWorkspaceMemberRole("ws1"), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    await expect(result.current.mutateAsync({ userId: "u1", role: "viewer" })).rejects.toBeTruthy();
    await waitFor(() => {
      const cached = qc.getQueryData<{ members: any[] }>(["/api/workspaces/ws1/members"]);
      expect(cached?.members[0].role).toBe("admin");
    });
  });

  it("useRemoveWorkspaceMember restores the removed member on 500", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["/api/workspaces/ws1/members"], {
      members: [{ userId: "u1", role: "admin" }, { userId: "u2", role: "editor" }],
    });
    server.use(
      http.delete("/api/workspaces/:wsId/members/:userId", () =>
        HttpResponse.json({ success: false, error: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderHook(() => useRemoveWorkspaceMember("ws1"), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    await expect(result.current.mutateAsync("u2")).rejects.toBeTruthy();
    await waitFor(() => {
      const cached = qc.getQueryData<{ members: any[] }>(["/api/workspaces/ws1/members"]);
      expect(cached?.members.map((m) => m.userId)).toEqual(["u1", "u2"]);
    });
  });

  it("useRevokeWorkspaceInvitation restores the invitation on 410 reject", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["/api/workspaces/ws1/invitations"], {
      invitations: [{ id: "inv1", email: "ada@x.com" }],
    });
    server.use(
      http.delete("/api/workspaces/:wsId/invitations/:id", () =>
        HttpResponse.json({ success: false, error: "already accepted" }, { status: 410 }),
      ),
    );
    const { result } = renderHook(() => useRevokeWorkspaceInvitation("ws1"), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    await expect(result.current.mutateAsync("inv1")).rejects.toBeTruthy();
    await waitFor(() => {
      const cached = qc.getQueryData<{ invitations: any[] }>(["/api/workspaces/ws1/invitations"]);
      expect(cached?.invitations[0].id).toBe("inv1");
    });
  });
});
