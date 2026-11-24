import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { http, HttpResponse } from "msw";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { ConnectCard } from "./ConnectCard";

// ActionChip imports posthog-js — mock it to avoid initialisation errors in jsdom
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// useGithubInstallation reads the workspace id from useAuth.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-test-1" } }),
}));

describe("ConnectCard", () => {
  const baseCard = {
    integrationType: "linear" as const,
    displayName: "Linear",
    capabilityBlurb: "Pace can search and create Linear issues",
    logoUrl: null,
  };
  const wsId = "ws-test-1";

  beforeEach(() => {
    server.use(
      http.get(`/api/workspaces/${wsId}/integrations`, () =>
        HttpResponse.json({ success: true, data: [] })
      ),
    );
    vi.spyOn(window, "open").mockImplementation(() => null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders displayName + capabilityBlurb", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="admin" />, {
      queryClient: makeTestClient(),
    });
    // "Linear" appears in both the title div AND the blurb text; use getAllByText to avoid ambiguity
    expect(screen.getAllByText(/Linear/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pace can search and create Linear issues/)).toBeInTheDocument();
  });

  it("admin sees a Connect button; clicking opens /integrations#linear in a new tab", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="admin" />, {
      queryClient: makeTestClient(),
    });
    const btn = await screen.findByRole("button", { name: /connect/i });
    fireEvent.click(btn);
    expect(window.open).toHaveBeenCalledWith("/integrations#linear", "_blank");
  });

  it("owner sees a Connect button", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="owner" />, {
      queryClient: makeTestClient(),
    });
    expect(screen.getByRole("button", { name: /connect/i })).toBeInTheDocument();
  });

  it("editor sees non-clickable 'ask admin' info text, NOT a button", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="editor" />, {
      queryClient: makeTestClient(),
    });
    // No Connect button, and the ask-admin affordance is plain text — not a button.
    expect(screen.queryByRole("button", { name: /^connect$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ask.+admin.+connect/i })).not.toBeInTheDocument();
    expect(screen.getByText(/ask.+admin.+connect/i)).toBeInTheDocument();
  });

  it("viewer sees non-clickable 'ask admin' info text, NOT a button", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="viewer" />, {
      queryClient: makeTestClient(),
    });
    expect(screen.queryByRole("button", { name: /^connect$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ask.+admin.+connect/i })).not.toBeInTheDocument();
    expect(screen.getByText(/ask.+admin.+connect/i)).toBeInTheDocument();
  });

  it("flips to 'Connected ✓' when the integrations query data shows linear active", async () => {
    renderWithProviders(
      <ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="admin" />,
      { queryClient: makeTestClient() }
    );
    await screen.findByRole("button", { name: /connect/i });

    server.use(
      http.get(`/api/workspaces/${wsId}/integrations`, () =>
        HttpResponse.json({
          success: true,
          data: [
            {
              id: "i-1", workspaceId: wsId, integrationType: "linear", integrationName: null,
              status: "active", configuration: {}, lastSyncedAt: null, hasCredentials: true,
              createdAt: "", updatedAt: "",
            },
          ],
        })
      ),
    );
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => {
      expect(screen.getByText(/connected/i)).toBeInTheDocument();
    });
  });

  it("github card: links to /integrations#github, and flips to connected from the installation query, not the integrations list", async () => {
    const githubCard = { integrationType: "github", displayName: "GitHub", capabilityBlurb: "Pace can read PR activity", logoUrl: null };
    let installed = false;
    server.use(
      http.get(`/api/workspaces/${wsId}/github/installation`, () =>
        HttpResponse.json({
          success: true,
          data: installed ? { id: "gi-1", workspaceId: wsId, installationId: "1", accountLogin: "acme", accountType: "Organization", createdAt: "" } : null,
        })
      ),
    );
    renderWithProviders(<ConnectCard card={githubCard} workspaceId={wsId} workspaceRole="admin" />, {
      queryClient: makeTestClient(),
    });
    fireEvent.click(await screen.findByRole("button", { name: /connect/i }));
    expect(window.open).toHaveBeenCalledWith("/integrations#github", "_blank");

    installed = true;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => {
      expect(screen.getByText(/connected github/i)).toBeInTheDocument();
    });
  });

  it("status region has aria-live='polite' for screen readers", async () => {
    const { container } = renderWithProviders(
      <ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="admin" />,
      { queryClient: makeTestClient() }
    );
    const live = container.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
  });

  it("renders the card without crashing when logoUrl is null (monogram or bundled asset)", async () => {
    renderWithProviders(<ConnectCard card={baseCard} workspaceId={wsId} workspaceRole="admin" />, {
      queryClient: makeTestClient(),
    });
    // "Linear" appears in both the title div AND the blurb — confirm at least one match
    expect(screen.getAllByText(/Linear/).length).toBeGreaterThan(0);
  });
});
