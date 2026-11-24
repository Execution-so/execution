import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, delay } from "msw";
import { server } from "../test/msw-server";
import { usePaceEnabled, useUpdatePaceEnabled } from "./use-pace-enabled";

// Hoisted mocks shared across tests (matches use-user-prefs.test.tsx pattern).
const refreshUserMock = vi.fn().mockResolvedValue(undefined);
const workspaceRef: { current: Record<string, unknown> | null } = {
  current: {
    id: "ws-1",
    name: "Test WS",
    slug: "test-ws",
    role: "owner",
    paceEnabled: true,
  },
};

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: workspaceRef.current,
    refreshUser: refreshUserMock,
  }),
}));

const sonnerErrorMock = vi.fn();
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => sonnerErrorMock(...args) },
}));

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  refreshUserMock.mockClear();
  sonnerErrorMock.mockClear();
  workspaceRef.current = {
    id: "ws-1",
    name: "Test WS",
    slug: "test-ws",
    role: "owner",
    paceEnabled: true,
  };
});

describe("usePaceEnabled", () => {
  it("returns true when workspace.paceEnabled === true", () => {
    workspaceRef.current = { ...workspaceRef.current!, paceEnabled: true };
    const { result } = renderHook(() => usePaceEnabled(), { wrapper: makeWrapper() });
    expect(result.current).toBe(true);
  });

  it("returns false when workspace.paceEnabled === false", () => {
    workspaceRef.current = { ...workspaceRef.current!, paceEnabled: false };
    const { result } = renderHook(() => usePaceEnabled(), { wrapper: makeWrapper() });
    expect(result.current).toBe(false);
  });

  it("returns true (back-compat default) when paceEnabled is undefined", () => {
    workspaceRef.current = {
      id: "ws-1",
      name: "Test WS",
      slug: "test-ws",
      role: "owner",
    };
    const { result } = renderHook(() => usePaceEnabled(), { wrapper: makeWrapper() });
    expect(result.current).toBe(true);
  });
});

describe("useUpdatePaceEnabled", () => {
  it("happy path: PATCHes, refreshUser is called", async () => {
    server.use(
      http.patch("/api/workspaces/ws-1/pace-enabled", async () => {
        await delay(10);
        return HttpResponse.json({ success: true, workspace: { id: "ws-1", paceEnabled: false } });
      }),
    );

    const { result } = renderHook(() => useUpdatePaceEnabled(), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      await result.current.mutateAsync(false);
    });

    expect(refreshUserMock).toHaveBeenCalledOnce();
    expect(sonnerErrorMock).not.toHaveBeenCalled();
  });

  it("error path: 500 → toast.error + refreshUser to resync", async () => {
    server.use(
      http.patch("/api/workspaces/ws-1/pace-enabled", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );

    const { result } = renderHook(() => useUpdatePaceEnabled(), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      try {
        await result.current.mutateAsync(false);
      } catch {
        // mutation re-throws; not relevant here.
      }
    });

    await waitFor(() => {
      expect(sonnerErrorMock).toHaveBeenCalledWith(
        expect.stringMatching(/couldn't save pace/i),
      );
    });
    expect(refreshUserMock).toHaveBeenCalledOnce();
  });

  it("pending state: isPending true while in flight, false on settle", async () => {
    // Use a manually-released promise so we can observe the pending window
    // deterministically (avoids racing the MSW delay against React commits).
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch("/api/workspaces/ws-1/pace-enabled", async () => {
        await gate;
        return HttpResponse.json({ success: true });
      }),
    );

    const { result } = renderHook(() => useUpdatePaceEnabled(), {
      wrapper: makeWrapper(),
    });

    expect(result.current.isPending).toBe(false);

    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.mutateAsync(false);
    });

    await waitFor(() => {
      expect(result.current.isPending).toBe(true);
    });

    release();

    await act(async () => {
      await pending;
    });

    await waitFor(() => {
      expect(result.current.isPending).toBe(false);
    });
  });
});
