import { describe, it, expect, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import { TooltipProvider } from "@/components/ui/tooltip";
import { InitiativeRailLinkedWork } from "./InitiativeRailLinkedWork";

// IntegrationSyncSection's linked-state branch uses Tooltip without its own
// provider; production-wise it's covered by App.tsx / AppLayout. Wrap each
// render here.
function withTooltipProvider(node: React.ReactNode) {
  return <TooltipProvider>{node}</TooltipProvider>;
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "returnNull" }) },
      mutations: { retry: false },
    },
  });
}

const baseInitiative = {
  id: "i1",
  workspaceId: "ws1",
  externalIntegrationType: null as string | null,
  externalIntegrationId: null as string | null,
  externalLink: null as string | null,
  externalLastSyncedAt: null as string | null,
  progressPercentage: "0" as string | null,
  status: "in_progress" as string,
};

beforeEach(() => {
  // AuthProvider's checkAuth() short-circuits when there's no accessToken in
  // localStorage, leaving currentWorkspace null. IntegrationSyncSection then
  // sees workspaceId="" and renders the "Connect Linear in Settings..." path
  // instead of the link button. Seed both before mount.
  localStorage.setItem("accessToken", "test-access-token");
  localStorage.setItem("currentWorkspaceId", "ws1");

  // AuthProvider hits /api/auth/me on mount when withAuth: true.
  // Stub a logged-in editor so canEdit branches off "viewer".
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u1", fullName: "Sohaib Thiab", email: "s@example.com", avatarUrl: null },
        currentWorkspace: { id: "ws1", name: "Test", role: "editor" },
        workspaces: [{ id: "ws1", name: "Test", role: "editor" }],
      } }),
    ),
    http.get("/api/auth/teams", () => HttpResponse.json({ teams: [] })),
  );
});

describe("InitiativeRailLinkedWork", () => {
  it("shows 'Connect in Settings' empty state when no integrations connected anywhere", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: { initiative: { ...baseInitiative } } }),
      ),
      http.get("/api/workspaces/:wsId/integrations", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
      http.get("/api/installations/github/me", () => HttpResponse.json(null)),
    );
    renderWithProviders(
      withTooltipProvider(
        <InitiativeRailLinkedWork workspaceId="ws1" initiativeId="i1" />,
      ),
      { queryClient: makeQueryClient(), withAuth: true },
    );
    expect(
      await screen.findByText(/Connect Linear, Jira, or GitHub/i),
    ).toBeInTheDocument();
    // Regression: no disabled-cursor stub buttons survive.
    expect(screen.queryByRole("button", { name: /link.*project/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /link.*repo/i })).not.toBeInTheDocument();
  });

  it("renders the Linear sync section when Linear integration is active", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: { initiative: { ...baseInitiative } } }),
      ),
      http.get("/api/workspaces/:wsId/integrations", () =>
        HttpResponse.json({
          success: true,
          data: [{ integrationType: "linear", status: "active" }],
        }),
      ),
      http.get("/api/installations/github/me", () => HttpResponse.json(null)),
    );
    renderWithProviders(
      withTooltipProvider(
        <InitiativeRailLinkedWork workspaceId="ws1" initiativeId="i1" />,
      ),
      { queryClient: makeQueryClient(), withAuth: true },
    );
    // IntegrationSyncSection renders "Linear Integration" label
    expect(await screen.findByText(/Linear Integration/i)).toBeInTheDocument();
    // And exposes a "Link to Linear Project" button (functional, not disabled).
    // Use findBy because hasIntegration depends on a separate /integrations
    // query resolving inside IntegrationSyncSection.
    expect(
      await screen.findByRole("button", { name: /Link to Linear Project/i }),
    ).toBeEnabled();
  });

  it("hides Jira when initiative is already linked to Linear", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: {
            ...baseInitiative,
            externalIntegrationType: "linear",
            externalIntegrationId: "proj-abc",
            externalLink: "https://linear.app/project/proj-abc",
          },
        } }),
      ),
      http.get("/api/workspaces/:wsId/integrations", () =>
        HttpResponse.json({
          success: true,
          data: [
            { integrationType: "linear", status: "active" },
            { integrationType: "jira", status: "active" },
          ],
        }),
      ),
      http.get("/api/installations/github/me", () => HttpResponse.json(null)),
    );
    renderWithProviders(
      withTooltipProvider(
        <InitiativeRailLinkedWork workspaceId="ws1" initiativeId="i1" />,
      ),
      { queryClient: makeQueryClient(), withAuth: true },
    );
    expect(await screen.findByText(/Linear Integration/i)).toBeInTheDocument();
    expect(screen.queryByText(/Jira Integration/i)).not.toBeInTheDocument();
  });
});
