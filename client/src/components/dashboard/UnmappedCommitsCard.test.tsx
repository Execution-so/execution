import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../../test/msw-server";
import { UnmappedCommitsCard } from "./UnmappedCommitsCard";

const workspaceRef: { current: { id: string } | null } = { current: null };

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: workspaceRef.current }),
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/dashboard/strategy", vi.fn()],
}));

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("UnmappedCommitsCard", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
    workspaceRef.current = { id: "ws-1" };
  });

  // Regression: friend stuck in onboarding refreshed → currentWorkspace was
  // null for one render → useUnmappedCommits returned `{ data: undefined,
  // isLoading: false }` → JSX else branch ran `data!.items.map` → crash.
  // Sentry: TypeError: Cannot read properties of undefined (reading 'items')
  it("does not crash when there is no workspace (query disabled)", () => {
    workspaceRef.current = null;
    const Wrapper = makeWrapper();
    expect(() =>
      render(
        <Wrapper>
          <UnmappedCommitsCard />
        </Wrapper>,
      ),
    ).not.toThrow();
    expect(screen.getByText(/Unmapped commits/i)).toBeInTheDocument();
  });

  it("does not crash when the query errors", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/dashboard/unmapped-commits", () =>
        HttpResponse.json({ success: false, error: "boom" }, { status: 500 }),
      ),
    );
    const Wrapper = makeWrapper();
    expect(() =>
      render(
        <Wrapper>
          <UnmappedCommitsCard />
        </Wrapper>,
      ),
    ).not.toThrow();
    await waitFor(() => {
      expect(screen.getByText(/Unmapped commits/i)).toBeInTheDocument();
    });
  });

  it("shows the 'Connect GitHub' empty state when no installation", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/dashboard/unmapped-commits", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [],
            count: 0,
            hasInstallation: false,
            totalRecentCommits: 0,
          },
        }),
      ),
    );
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <UnmappedCommitsCard />
      </Wrapper>,
    );
    await waitFor(() => {
      expect(screen.getByText(/Connect GitHub/i)).toBeInTheDocument();
    });
  });

  it("renders the list when there are unmapped commits", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/dashboard/unmapped-commits", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              {
                id: "c1",
                sha: "abc123",
                repo: "acme/web",
                branch: "main",
                message: "fix: stop crashing on empty workspace",
                authorLogin: "alice",
                authorAvatarUrl: null,
                commitUrl: "https://github.com/acme/web/commit/abc123",
                createdAt: new Date().toISOString(),
              },
            ],
            count: 1,
            hasInstallation: true,
            totalRecentCommits: 1,
          },
        }),
      ),
    );
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <UnmappedCommitsCard />
      </Wrapper>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("unmapped-commit-row-c1")).toBeInTheDocument();
    });
  });
});
