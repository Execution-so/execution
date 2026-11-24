import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import Blockers from "./Blockers";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: getQueryFn({ on401: "returnNull" }),
      },
      mutations: { retry: false },
    },
  });
}

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "t@e.com", name: "T", isSystemAdmin: false },
    currentWorkspace: { id: "ws1", name: "Test", role: "owner", subscriptionTier: "pro_plus" },
    workspaceTeams: [{ id: "team-default", name: "Company", isDefault: true }],
    isLoading: false,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

vi.mock("@/components/drift-radar/DriftRadarTabs", () => ({
  DriftRadarTabs: () => <div data-testid="drift-radar-tabs-stub" />,
}));

describe("Blockers", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/workspaces/:id/teams*", () =>
        HttpResponse.json({ success: true, data: { teams: [{ id: "team-default", name: "Company", isDefault: true }] } }),
      ),
      http.get("*/api/workspaces/:id/dashboard/stats", () =>
        HttpResponse.json({ success: true, data: {
          atRiskKRs: [],
          blockedInitiatives: [],
          velocity: null,
          insights: [],
          stats: {},
        } }),
      ),
    );
  });

  it("renders without throwing", async () => {
    renderWithProviders(<Blockers />, { queryClient: makeQueryClient() });
    await waitFor(() => expect(screen.getAllByRole("heading").length).toBeGreaterThan(0));
  });
});

describe("Blockers — resolve mutation", () => {
  let resolvedBody: { status?: string; initiativeId?: string } | null = null;
  beforeEach(() => {
    resolvedBody = null;
    server.use(
      http.get("*/api/workspaces/:id/teams*", () =>
        HttpResponse.json({ success: true, data: { teams: [{ id: "team-default", name: "Company", isDefault: true }] } }),
      ),
      http.get("*/api/workspaces/:id/dashboard/stats", () =>
        HttpResponse.json({ success: true, data: {
          atRiskKRs: [],
          blockedInitiatives: [
            {
              id: "i1",
              title: "Mobile launch",
              description: "Waiting on legal sign-off",
              endDate: null,
              planId: null,
              teamId: null,
              ownerId: "u1",
              status: "blocked",
              blockerReason: "Waiting on legal",
            },
          ],
          velocity: null,
          insights: [],
          stats: {},
        } }),
      ),
      http.patch("*/api/workspaces/:id/initiatives/:initiativeId", async ({ request, params }) => {
        const body = (await request.json()) as { status?: string };
        resolvedBody = { status: body.status, initiativeId: String(params.initiativeId) };
        return HttpResponse.json({ success: true, data: { data: { id: params.initiativeId, status: body.status } } });
      }),
    );
  });

  it("resolves a blocked initiative when the resolve button is clicked", async () => {
    renderWithProviders(<Blockers />, { queryClient: makeQueryClient() });
    const resolveBtn = await screen.findByRole("button", { name: /resolve blocker: mobile launch/i });
    await userEvent.click(resolveBtn);
    await waitFor(() => {
      expect(resolvedBody?.initiativeId).toBe("i1");
      expect(resolvedBody?.status).toBe("in_progress");
    });
  });
});
