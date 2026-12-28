import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";

// Mock useAuth so the SystemAdmin page sees an admin user immediately. The
// real AuthProvider's async hydration introduces timing flakiness orthogonal
// to what we're testing here.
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
    accessToken: "test-token",
    isLoading: false,
    isAuthenticated: true,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import SystemAdmin from "./SystemAdmin";

describe("SystemAdmin", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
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

  it("renders the admin page", async () => {
    renderWithProviders(<SystemAdmin />);
    await waitFor(() => {
      const overviewTab = screen.queryByText(/overview/i);
      const workspacesTab = screen.queryByText(/workspaces/i);
      const usersTab = screen.queryByText(/users/i);
      expect(overviewTab || workspacesTab || usersTab).toBeTruthy();
    });
  });

  it("offers Convert trial on both running mid-trial and locked non-free workspaces", async () => {
    const patched: Array<{ id: string; tier: string }> = [];
    server.use(
      http.get("*/api/system-admin/workspaces", () =>
        HttpResponse.json({
          success: true,
          data: {
            workspaces: [
              {
                id: "w-trialing",
                name: "Mid Trial Co",
                plan: "pro",
                subscriptionTier: "pro",
                monthlyTokenBudget: 4000000,
                monthlyTokensUsed: 0,
                memberCount: 1,
                ownerEmail: "a@mid.test",
                usagePercent: 0,
                locked: false,
                isTrialing: true,
                stripeSubscriptionStatus: null,
                createdAt: "2026-12-01T00:00:00.000Z",
              },
              {
                id: "w-locked",
                name: "Locked Trial Co",
                plan: "pro",
                subscriptionTier: "pro",
                monthlyTokenBudget: 4000000,
                monthlyTokensUsed: 0,
                memberCount: 1,
                ownerEmail: "c@locked.test",
                usagePercent: 0,
                locked: true,
                isTrialing: false,
                stripeSubscriptionStatus: null,
                createdAt: "2026-11-15T00:00:00.000Z",
              },
              {
                id: "w-free",
                name: "Free Locked Co",
                plan: "free",
                subscriptionTier: "free",
                monthlyTokenBudget: 125000,
                monthlyTokensUsed: 0,
                memberCount: 1,
                ownerEmail: "d@free.test",
                usagePercent: 0,
                locked: true,
                isTrialing: false,
                stripeSubscriptionStatus: null,
                createdAt: "2026-11-10T00:00:00.000Z",
              },
              {
                id: "w-paid",
                name: "Paid Co",
                plan: "pro",
                subscriptionTier: "pro",
                monthlyTokenBudget: 4000000,
                monthlyTokensUsed: 0,
                memberCount: 1,
                ownerEmail: "b@paid.test",
                usagePercent: 0,
                locked: false,
                isTrialing: false,
                stripeSubscriptionStatus: "active",
                createdAt: "2026-11-01T00:00:00.000Z",
              },
            ],
          },
        }),
      ),
      http.patch("*/api/system-admin/workspaces/:id/tier", async ({ params, request }) => {
        const body = (await request.json()) as { tier: string };
        patched.push({ id: String(params.id), tier: body.tier });
        return HttpResponse.json({ success: true, tier: body.tier });
      }),
    );
    renderWithProviders(<SystemAdmin />);
    const workspacesTab = await screen.findByRole("button", { name: /workspaces/i });
    await userEvent.click(workspacesTab);
    const midTrialBtn = await screen.findByRole("button", { name: "Convert trial for Mid Trial Co" });
    expect(screen.getByRole("button", { name: "Convert trial for Locked Trial Co" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convert trial for Free Locked Co" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Convert trial for Paid Co" })).toBeNull();

    await userEvent.click(midTrialBtn);
    await waitFor(() => expect(patched).toEqual([{ id: "w-trialing", tier: "pro" }]));
  });
});

describe("SystemAdmin — read-gaps view", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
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
      http.get("*/api/system-admin/read-gaps", () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              tool: "amplitude",
              targetKey: "mau",
              reason: "not_found",
              occurrences: 3,
              demandCount: 1,
            },
          ],
        }),
      ),
    );
  });

  it("renders aggregated gap rows after navigating to Read Gaps tab", async () => {
    renderWithProviders(<SystemAdmin />);

    // Click into the Read Gaps tab
    const readGapsTab = await screen.findByRole("button", { name: /read gaps/i });
    await userEvent.click(readGapsTab);

    expect(await screen.findByText("amplitude")).toBeInTheDocument();
  });
});

describe("SystemAdmin, catalog health view", () => {
  function serveCatalogHealth(data: unknown[]) {
    localStorage.setItem("accessToken", "test-token");
    server.use(
      http.get("*/api/system-admin/stats", () =>
        HttpResponse.json({ success: true, data: {
          platformStats: { totalUsers: 0, activeUsers: 0, totalWorkspaces: 0 },
          betaStats: { pending: 0, approved: 0, rejected: 0, total: 0 },
        } }),
      ),
      http.get("*/api/system-admin/catalog-health", () => HttpResponse.json({ success: true, data })),
    );
  }

  it("lists a flagged app with its key, issue and reason", async () => {
    serveCatalogHealth([
      {
        catalogKey: "google_drive",
        displayName: "Google Drive",
        healthIssue: "slug_collision",
        healthReason: "Shares the display name with googledrive",
        healthSince: "2026-11-12T08:00:00.000Z",
      },
    ]);
    renderWithProviders(<SystemAdmin />);
    await userEvent.click(await screen.findByRole("button", { name: /catalog health/i }));

    expect(await screen.findByText("google_drive")).toBeInTheDocument();
    expect(screen.getByText("slug collision")).toBeInTheDocument();
    expect(screen.getByText("Shares the display name with googledrive")).toBeInTheDocument();
  });

  it("says what will land here when nothing is flagged", async () => {
    serveCatalogHealth([]);
    renderWithProviders(<SystemAdmin />);
    await userEvent.click(await screen.findByRole("button", { name: /catalog health/i }));

    expect(await screen.findByText(/Nothing is flagged right now/)).toBeInTheDocument();
  });
});

describe("SystemAdmin — tier dropdown", () => {
  let tierUpdate: { id: string; tier: string } | null = null;

  beforeEach(() => {
    tierUpdate = null;
    localStorage.setItem("accessToken", "test-token");
    server.use(
      http.get("*/api/system-admin/stats", () =>
        HttpResponse.json({ success: true, data: {
          platformStats: { totalUsers: 1, activeUsers: 1, totalWorkspaces: 1 },
          betaStats: { pending: 0, approved: 0, rejected: 0, total: 0 },
        } }),
      ),
      http.get("*/api/system-admin/users*", () => HttpResponse.json({ success: true, data: { users: [] } })),
      http.get("*/api/system-admin/workspaces", () =>
        HttpResponse.json({ success: true, data: {
          workspaces: [
            {
              id: "ws1",
              name: "Acme",
              plan: "pro",
              subscriptionTier: "pro",
              monthlyTokenBudget: 500000,
              monthlyTokensUsed: 100000,
              memberCount: 5,
              ownerEmail: "owner@acme.com",
              usagePercent: 20,
              createdAt: "2026-01-01",
            },
          ],
        } }),
      ),
      http.get("*/api/system-admin/beta-feedback", () => HttpResponse.json({ success: true, data: { feedback: [] } })),
      http.patch("*/api/system-admin/workspaces/:id/tier", async ({ request, params }) => {
        const body = (await request.json()) as { tier: string };
        tierUpdate = { id: String(params.id), tier: body.tier };
        return HttpResponse.json({ ok: true });
      }),
    );
  });

  it("updates a workspace tier via the dropdown", async () => {
    renderWithProviders(<SystemAdmin />);

    // Switch to the Workspaces tab.
    const workspacesTab = await screen.findByRole("button", { name: /workspaces/i });
    await userEvent.click(workspacesTab);

    // Find tier dropdown trigger by aria-label (added in the v2 polish pass).
    const trigger = await screen.findByLabelText(/subscription tier for acme/i);
    await userEvent.click(trigger);

    // Select pro_plus from the dropdown options, listed under the name it is sold as.
    const proPlusOption = await screen.findByRole("option", { name: "Business" });
    await userEvent.click(proPlusOption);

    await waitFor(() => {
      expect(tierUpdate?.id).toBe("ws1");
      expect(tierUpdate?.tier).toMatch(/pro_plus/i);
    });
  });
});
