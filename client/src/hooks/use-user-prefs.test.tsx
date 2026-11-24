import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, delay } from "msw";
import { server } from "../test/msw-server";
import { mergePrefs, useUserPrefs } from "./use-user-prefs";

// Hoisted mocks so the runtime swap-in for useAuth() is shared across tests.
const refreshUserMock = vi.fn().mockResolvedValue(undefined);
const userRef: { current: Record<string, unknown> } = {
  current: {
    id: "u1",
    email: "test@example.com",
    fullName: "Test",
    jobTitle: null,
    avatarUrl: null,
    status: "active",
    emailVerified: true,
    isSystemAdmin: false,
    density: "comfortable",
    tourCompletedAt: null,
    defaultView: null,
    timezone: null,
    lastVisitDismissedAt: null,
    coachmarksSeen: {},
  },
};

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: userRef.current, refreshUser: refreshUserMock }),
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

describe("mergePrefs (pure)", () => {
  it("returns user values when there are no optimistic overrides", () => {
    const merged = mergePrefs({ density: "compact", timezone: "UTC" }, {});
    expect(merged.density).toBe("compact");
    expect(merged.timezone).toBe("UTC");
    expect(merged.tourCompletedAt).toBeNull();
  });

  it("optimistic overrides win over user values", () => {
    const merged = mergePrefs({ density: "compact" }, { density: "spacious" });
    expect(merged.density).toBe("spacious");
  });

  it("optimistic null clears a server value (e.g. resetting to default)", () => {
    const merged = mergePrefs({ density: "compact" }, { density: null });
    expect(merged.density).toBeNull();
  });

  it("ignores keys not in the optimistic object", () => {
    const merged = mergePrefs({ density: "compact" }, { timezone: "UTC" });
    expect(merged.density).toBe("compact"); // server value
    expect(merged.timezone).toBe("UTC"); // override
  });

  it("returns all-null defaults when user is null/undefined", () => {
    const merged = mergePrefs(null, {});
    expect(merged).toEqual({
      tourCompletedAt: null,
      density: null,
      defaultView: null,
      timezone: null,
      lastVisitDismissedAt: null,
      notificationsNudgeDismissedAt: null,
      coachmarksSeen: {},
    });
  });
});

describe("useUserPrefs", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
    sonnerErrorMock.mockClear();
    refreshUserMock.mockClear();
  });

  it("reads initial values from useAuth().user", () => {
    const { result } = renderHook(() => useUserPrefs(), { wrapper: makeWrapper() });
    expect(result.current.prefs.density).toBe("comfortable");
  });

  it("writes optimistically before the server replies, commits on success", async () => {
    server.use(
      http.patch("/api/users/me/preferences", async () => {
        await delay(20);
        return HttpResponse.json({ success: true, data: { user: { id: "u1", density: "compact" } } });
      }),
    );

    const { result } = renderHook(() => useUserPrefs(), { wrapper: makeWrapper() });
    expect(result.current.prefs.density).toBe("comfortable");

    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.setPref("density", "compact");
    });

    // Optimistic value is visible synchronously, before the server replies
    expect(result.current.prefs.density).toBe("compact");

    await act(async () => {
      await pending;
    });

    // After commit, the optimistic layer cleared and refreshUser was called
    expect(refreshUserMock).toHaveBeenCalledOnce();
    expect(sonnerErrorMock).not.toHaveBeenCalled();
  });

  it("reverts the optimistic write and toasts on server error", async () => {
    server.use(
      http.patch("/api/users/me/preferences", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );

    const { result } = renderHook(() => useUserPrefs(), { wrapper: makeWrapper() });

    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.setPref("density", "compact");
    });

    expect(result.current.prefs.density).toBe("compact"); // optimistic

    await act(async () => {
      try {
        await pending;
      } catch {
        // Hook re-throws so callers can react; we don't care here.
      }
    });

    await waitFor(() => {
      expect(result.current.prefs.density).toBe("comfortable"); // reverted
    });
    expect(sonnerErrorMock).toHaveBeenCalledWith(
      expect.stringMatching(/couldn't save/i),
    );
    expect(refreshUserMock).not.toHaveBeenCalled();
  });
});
