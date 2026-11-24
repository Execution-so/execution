import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";

// Stub useAuth so the card sees a stable workspace immediately. The real
// AuthProvider's async hydration introduces timing flakiness that's
// orthogonal to what we're testing here.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: { id: "ws1", name: "Test", role: "owner" },
    user: { id: "u1", fullName: "Sohaib", email: "s@example.com", avatarUrl: null },
    isLoading: false,
    workspaces: [{ id: "ws1", name: "Test", role: "owner" }],
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { OverdueInitiativesCard } from "./OverdueInitiativesCard";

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

beforeEach(() => {
  localStorage.setItem("accessToken", "test-access-token");
});

describe("OverdueInitiativesCard", () => {
  it("shows the empty state with a checkmark when count = 0", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/dashboard/overdue-initiatives",
        () => HttpResponse.json({ count: 0, items: [] }),
      ),
    );
    renderWithProviders(<OverdueInitiativesCard />, {
      queryClient: makeQueryClient(),
    });
    expect(
      await screen.findByText(/No overdue initiatives/i),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("overdue-count-badge")).not.toBeInTheDocument();
    // The header "View all →" link only shows when count > 0; "+ N more"
    // line only when items.length < count. Neither should be in empty state.
    expect(screen.queryByText(/View all/i)).not.toBeInTheDocument();
  });

  it("renders count badge + top items + days-late chip", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/dashboard/overdue-initiatives",
        () =>
          HttpResponse.json({
            count: 2,
            items: [
              {
                id: "i1",
                title: "Q2 pricing rollout",
                ownerName: "Dana Lee",
                ownerAvatarUrl: null,
                status: "in_progress",
                endDate: "2026-04-21",
                daysOverdue: 14,
              },
              {
                id: "i2",
                title: "Finish corporate website",
                ownerName: "Sohaib Thiab",
                ownerAvatarUrl: null,
                status: "blocked",
                endDate: "2026-04-29",
                daysOverdue: 6,
              },
            ],
          }),
      ),
    );
    renderWithProviders(<OverdueInitiativesCard />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText("Q2 pricing rollout")).toBeInTheDocument();
    expect(screen.getByText("Finish corporate website")).toBeInTheDocument();
    expect(screen.getByText("14 days late")).toBeInTheDocument();
    expect(screen.getByText("6 days late")).toBeInTheDocument();
    expect(screen.getByTestId("overdue-count-badge")).toHaveTextContent("2");
    // "View all" must land on a list already filtered to overdue items.
    expect(screen.getByRole("link", { name: /view all/i })).toHaveAttribute(
      "href",
      "/initiatives?filter=overdue",
    );
  });

  it("uses singular 'day' label for exactly 1 day overdue", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/dashboard/overdue-initiatives",
        () =>
          HttpResponse.json({
            count: 1,
            items: [
              {
                id: "i1",
                title: "Yesterday's deadline",
                ownerName: null,
                ownerAvatarUrl: null,
                status: "in_progress",
                endDate: "2026-05-04",
                daysOverdue: 1,
              },
            ],
          }),
      ),
    );
    renderWithProviders(<OverdueInitiativesCard />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText("1 day late")).toBeInTheDocument();
  });

  it("shows '+ N more' note when items < count", async () => {
    server.use(
      http.get(
        "/api/workspaces/:wsId/dashboard/overdue-initiatives",
        () =>
          HttpResponse.json({
            count: 12,
            items: [
              {
                id: "i1",
                title: "One",
                ownerName: "A",
                ownerAvatarUrl: null,
                status: "in_progress",
                endDate: "2026-04-29",
                daysOverdue: 6,
              },
            ],
          }),
      ),
    );
    renderWithProviders(<OverdueInitiativesCard />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText(/\+ 11 more not shown/i)).toBeInTheDocument();
    // Both the header and "+N more" links point at the overdue filter.
    for (const link of screen.getAllByRole("link", { name: /view all/i })) {
      expect(link).toHaveAttribute("href", "/initiatives?filter=overdue");
    }
  });
});
