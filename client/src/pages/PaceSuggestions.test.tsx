import type { ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import PaceSuggestions from "./PaceSuggestions";

const wsId = "ws-test-1";

// AppLayout pulls in workspace chrome we don't need here — pass children through.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// useAuth provides currentWorkspace.id — the only field the page reads.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: wsId } }),
}));

// Sonner toast — not exercised in these smoke tests but referenced by the page.
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

describe("PaceSuggestions (commit mappings)", () => {
  beforeEach(() => {
    server.use(
      http.get(`*/api/workspaces/${wsId}/github/mappings`, () =>
        HttpResponse.json({ data: { active: [], proposed: [] } }),
      ),
      // Default to "not installed" — individual tests override.
      http.get(`*/api/workspaces/${wsId}/github/installation`, () =>
        HttpResponse.json({ data: null }),
      ),
      // The pull requests section renders nothing until GitHub is connected
      // (its own tests: components/github/PullRequestsByKeyResult.test.tsx).
      http.get(`*/api/workspaces/${wsId}/github/pull-requests`, () =>
        HttpResponse.json({
          success: true,
          data: { connected: false, appConfigured: true, aiConfigured: false, canSort: true, windowDays: 30, pullRequests: [], total: 0, keyResults: [] },
        }),
      ),
    );
  });

  it("renders the header title", async () => {
    renderWithProviders(<PaceSuggestions />);
    expect(await screen.findByRole("heading", { level: 1, name: "Pull Requests" })).toBeInTheDocument();
  });

  it("shows the Connect-GitHub EmptyState when GitHub App is not installed", async () => {
    renderWithProviders(<PaceSuggestions />);
    expect(
      await screen.findByText("Connect GitHub to start mapping commits"),
    ).toBeInTheDocument();
  });

  it("shows the installed-no-mappings EmptyState when GitHub is installed", async () => {
    server.use(
      http.get(`*/api/workspaces/${wsId}/github/installation`, () =>
        HttpResponse.json({
          data: {
            id: "inst-1",
            workspaceId: wsId,
            installationId: "12345",
            accountLogin: "acme",
            accountType: "Organization",
            createdAt: new Date().toISOString(),
          },
        }),
      ),
    );
    renderWithProviders(<PaceSuggestions />);
    expect(await screen.findByText("No new mappings to review")).toBeInTheDocument();
    // The "Connect GitHub" CTA must NOT appear when already installed.
    expect(screen.queryByRole("link", { name: /connect github/i })).not.toBeInTheDocument();
  });

  it("renders the PaceSays nudge", async () => {
    renderWithProviders(<PaceSuggestions />);
    // PaceSays renders the literal text "PACE SAYS" as the header label.
    expect(await screen.findByText(/PACE SAYS/i)).toBeInTheDocument();
  });
});
