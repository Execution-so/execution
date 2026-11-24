import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../../test/msw-server";
import { SinceLastVisitStrip } from "./SinceLastVisitStrip";

// Mock controllers — set by individual tests.
const userRef: { current: Record<string, unknown> | null } = { current: null };
const workspaceRef: { current: Record<string, unknown> | null } = { current: null };
const prefsRef: { current: { lastVisitDismissedAt: string | null } } = {
  current: { lastVisitDismissedAt: null },
};
const setPrefMock = vi.fn().mockResolvedValue(undefined);
const openChatMock = vi.fn();

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: userRef.current,
    currentWorkspace: workspaceRef.current,
  }),
}));

vi.mock("@/hooks/use-user-prefs", () => ({
  useUserPrefs: () => ({
    prefs: {
      tourCompletedAt: null,
      density: null,
      defaultView: null,
      timezone: null,
      lastVisitDismissedAt: prefsRef.current.lastVisitDismissedAt,
      notificationsNudgeDismissedAt: null,
      coachmarksSeen: {},
    },
    setPref: setPrefMock,
    isPending: false,
  }),
}));

vi.mock("@/layouts/AppLayout", () => ({
  usePace: () => ({ openChat: openChatMock }),
}));

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const ONE_DAY_AGO = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
const TWO_HOURS_AGO = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

describe("SinceLastVisitStrip", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
    setPrefMock.mockClear();
    openChatMock.mockClear();
    workspaceRef.current = { id: "ws-1" };
    prefsRef.current = { lastVisitDismissedAt: null };
  });

  it("renders nothing when user logged in < 24h ago", () => {
    userRef.current = { lastLoginAt: TWO_HOURS_AGO };
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );
    expect(screen.queryByTestId("since-last-visit-strip")).toBeNull();
  });

  it("renders Pace-voiced summary when user has been gone > 24h with non-zero counts", async () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    server.use(
      http.get("/api/workspaces/:wsId/momentum/since-last-visit", () =>
        HttpResponse.json({
          success: true,
          data: {
            clamped: false,
            since: ONE_DAY_AGO,
            counts: { checkin_submitted: 2, commit_pushed: 5 },
          },
        }),
      ),
    );

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("since-last-visit-strip")).toBeInTheDocument();
    });
    const text = screen.getByTestId("since-last-visit-strip").textContent ?? "";
    expect(text).toContain("commits landed");
    expect(text).toContain("check-ins logged");
    expect(text).toContain("Want a 60-second recap?");
  });

  it("renders 'Last 30 days' lead when the server clamped the since param", async () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    server.use(
      http.get("/api/workspaces/:wsId/momentum/since-last-visit", () =>
        HttpResponse.json({
          success: true,
          data: {
            clamped: true,
            since: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
            counts: { decision_made: 1 },
          },
        }),
      ),
    );

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("since-last-visit-strip").textContent).toContain(
        "Last 30 days",
      );
    });
  });

  it("hides silently when the server returns empty counts (degraded fallback)", async () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    server.use(
      http.get("/api/workspaces/:wsId/momentum/since-last-visit", () =>
        HttpResponse.json({
          success: true,
          data: { clamped: false, since: ONE_DAY_AGO, counts: {} },
        }),
      ),
    );

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    // Wait a beat so the query has a chance to resolve.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("since-last-visit-strip")).toBeNull();
  });

  it("'Show me' CTA opens Pace with the prefilled prompt", async () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    server.use(
      http.get("/api/workspaces/:wsId/momentum/since-last-visit", () =>
        HttpResponse.json({
          success: true,
          data: { clamped: false, since: ONE_DAY_AGO, counts: { commit_pushed: 3 } },
        }),
      ),
    );

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("since-last-visit-cta")).toBeInTheDocument();
    });
    act(() => {
      screen.getByTestId("since-last-visit-cta").click();
    });
    expect(openChatMock).toHaveBeenCalledOnce();
    expect(openChatMock.mock.calls[0][0]).toMatch(/summarize|recap|changed/i);
  });

  it("dismiss button writes lastVisitDismissedAt via setPref", async () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    server.use(
      http.get("/api/workspaces/:wsId/momentum/since-last-visit", () =>
        HttpResponse.json({
          success: true,
          data: { clamped: false, since: ONE_DAY_AGO, counts: { commit_pushed: 1 } },
        }),
      ),
    );

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("since-last-visit-dismiss")).toBeInTheDocument();
    });
    act(() => {
      screen.getByTestId("since-last-visit-dismiss").click();
    });
    expect(setPrefMock).toHaveBeenCalledOnce();
    expect(setPrefMock.mock.calls[0][0]).toBe("lastVisitDismissedAt");
    // Value should be a valid ISO string close to now.
    const writtenValue = setPrefMock.mock.calls[0][1];
    expect(typeof writtenValue).toBe("string");
    expect(Number.isNaN(new Date(writtenValue).getTime())).toBe(false);
  });

  it("renders nothing when user already dismissed since their last login", () => {
    userRef.current = { lastLoginAt: ONE_DAY_AGO };
    prefsRef.current = { lastVisitDismissedAt: new Date().toISOString() };

    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <SinceLastVisitStrip />
      </Wrapper>,
    );

    expect(screen.queryByTestId("since-last-visit-strip")).toBeNull();
  });
});
