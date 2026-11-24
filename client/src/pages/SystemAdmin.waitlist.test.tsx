import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import SystemAdmin from "./SystemAdmin";

// Authed system-admin user — mirror the pattern from SystemAdmin.test.tsx
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "admin@example.com",
      fullName: "Admin User",
      jobTitle: null,
      avatarUrl: null,
      status: "active",
      emailVerified: true,
      isSystemAdmin: true,
    },
    currentWorkspace: null,
    workspaces: [],
    activeTeamId: null,
    workspaceTeams: [],
    myTeams: [],
    accessToken: "fake-token",
    isLoading: false,
    isAuthenticated: true,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe("SystemAdmin > Waitlist tab", () => {
  beforeEach(() => {
    window.localStorage.setItem("accessToken", "fake-token");
    // Register baseline handlers for the tabs that always load
    server.use(
      http.get("*/api/system-admin/stats", () =>
        HttpResponse.json({ success: true, data: {
          platformStats: { totalUsers: 0, activeUsers: 0, totalWorkspaces: 0 },
          betaStats: { pending: 0, approved: 0, rejected: 0, total: 0 },
        } }),
      ),
      http.get("*/api/system-admin/users*", () => HttpResponse.json({ success: true, data: { users: [] } })),
      http.get("*/api/system-admin/workspaces", () => HttpResponse.json({ success: true, data: { workspaces: [] } })),
      http.get("*/api/system-admin/beta-feedback", () => HttpResponse.json({ success: true, data: { feedback: [] } })),
    );
  });

  it("renders the list and reflects total count", async () => {
    server.use(
      http.get("*/api/system-admin/waitlist*", () =>
        HttpResponse.json({ success: true, data: {
          rows: [
            { id: "w1", email: "a@x.com", source: "home", referer: null, createdAt: "2026-05-12T12:00:00Z" },
            {
              id: "w2",
              email: "b@x.com",
              source: "home",
              referer: "https://t.co",
              details: { company: "Acme", teamSize: "11-50", workLives: "Linear, Slack" },
              createdAt: "2026-05-12T12:01:00Z",
            },
          ],
          total: 2,
        } }),
      ),
    );
    renderWithProviders(<SystemAdmin />, { withAuth: false });
    await userEvent.click(screen.getByRole("button", { name: /waitlist/i }));
    await waitFor(() => expect(screen.getByText("a@x.com")).toBeInTheDocument());
    expect(screen.getByText("b@x.com")).toBeInTheDocument();
    expect(screen.getByText(/2 signups/i)).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("11-50")).toBeInTheDocument();
    expect(screen.getByText("Linear, Slack")).toBeInTheDocument();
  });

  it("triggers CSV download via fetch + blob (not window.location.href)", async () => {
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock");
    server.use(
      http.get("*/api/system-admin/waitlist*", ({ request }) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith("export.csv")) {
          return HttpResponse.text("email,source,referer,created_at\n", {
            headers: { "Content-Type": "text/csv" },
          });
        }
        return HttpResponse.json({ success: true, data: { rows: [], total: 0 } });
      }),
    );
    renderWithProviders(<SystemAdmin />, { withAuth: false });
    await userEvent.click(screen.getByRole("button", { name: /waitlist/i }));
    await userEvent.click(await screen.findByRole("button", { name: /export csv/i }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    URL.createObjectURL = originalCreate;
  });
});
