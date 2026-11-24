import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/msw-server";
import { isCloud, renderWithProviders } from "@/test/test-utils";
import { integrationsCopy } from "@/lib/copy/integrations";

const authState = vi.hoisted(() => ({ role: "owner", features: undefined as Record<string, boolean> | undefined }));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "t@e.com", name: "T", isSystemAdmin: false },
    currentWorkspace: {
      id: "ws1",
      name: "Test",
      role: authState.role,
      subscriptionTier: "pro_plus",
      features: authState.features,
    },
    workspaceTeams: [],
    isLoading: false,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

import Integrations from "./Integrations";

describe("Integrations (single page)", () => {
  let signalsAsked = 0;
  // Whether this person may create the server's GitHub App. No, nearly everywhere.
  let githubApp = { configured: true, canRegister: false, appUrl: "" };

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  beforeEach(() => {
    authState.role = "owner";
    authState.features = undefined;
    signalsAsked = 0;
    githubApp = { configured: true, canRegister: false, appUrl: window.location.origin };
    server.use(
      http.get("*/api/workspaces/:id/github/app", () => HttpResponse.json({ success: true, data: githubApp })),
      http.get("*/api/workspaces/:id/signals", () => {
        signalsAsked++;
        return HttpResponse.json({ success: true, enabled: false, data: [] });
      }),
      http.get("*/api/workspaces/:id/integrations", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
      // Catalog read — the page now renders IntegrationsCatalog unconditionally.
      http.get("*/api/workspaces/:id/integrations/catalog*", () =>
        HttpResponse.json({
          success: true,
          data: {
            entries: [
              {
                catalogKey: "notion",
                displayName: "Notion",
                category: "productivity",
                status: "supported_now",
                logoUrl: null,
                capabilityBlurb: "docs",
                connected: false,
              },
            ],
            total: 1,
          },
        }),
      ),
    );
  });

  it("renders the header title", async () => {
    renderWithProviders(<Integrations />);
    expect(await screen.findByText("Integrations")).toBeInTheDocument();
  });

  it("renders the PaceSays nudge", async () => {
    renderWithProviders(<Integrations />);
    expect(await screen.findByText(/PACE SAYS/i)).toBeInTheDocument();
  });

  it("renders one integrations page with no tab bar and no Agent Actions tab", async () => {
    renderWithProviders(<Integrations />);

    // The catalog loads async — wait for its search field to confirm the
    // single-page body has rendered.
    const search = await screen.findByLabelText(/search/i);
    expect(search).toBeInTheDocument();

    // The 3-tab shell is gone: no Agent Actions tab, no Browse tab button.
    expect(
      screen.queryByRole("button", { name: /agent actions/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^browse$/i }),
    ).not.toBeInTheDocument();
  });

  // fails_when=the page promises write-back to a workspace whose Pace writes to no tool (Cloud Free, self-host)
  it("promises write-back only where Pace can propose actions in the tools", async () => {
    const paid = renderWithProviders(<Integrations />);
    expect(await screen.findByText(/where it can write back/i)).toBeInTheDocument();
    expect(screen.getByText(/write access lets me draft tickets/i)).toBeInTheDocument();
    expect(await screen.findByTitle(/reads and writes for Notion/)).toBeInTheDocument();
    paid.unmount();

    authState.features = { agentActions: false };
    renderWithProviders(<Integrations />);
    expect(await screen.findByText("Where Pace gets its execution data.")).toBeInTheDocument();
    expect(screen.getByText(/Read access lets me see what's actually shipping\.$/)).toBeInTheDocument();
    // The tile's badge too: the flag reaches the catalog's tiles.
    expect(await screen.findByTitle("Our team hand-tests Pace's reads for Notion.")).toBeInTheDocument();
    expect(screen.queryByText(/write/i)).toBeNull();
  });

  // fails_when=a workspace whose Pace proposes no actions is still sent to the agent activity log, a page its plan does not have
  it.runIf(isCloud)("links to the agent activity log only where Pace can propose actions", async () => {
    const paid = renderWithProviders(<Integrations />);
    expect(await screen.findByRole("link", { name: /Agent activity/ })).toHaveAttribute("href", "/pace/activity");
    paid.unmount();

    authState.features = { agentActions: false };
    renderWithProviders(<Integrations />);
    expect(await screen.findByText("Where Pace gets its execution data.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Agent activity/ })).toBeNull();
  });

  // The GitHub tile leaves for GitHub, and GitHub sends the browser back here
  // with the answer in the address. Nothing used to read it.
  // fails_when=a refused or finished GitHub install comes back to a page that says nothing
  it.each([
    ["github=installed&action=install", "success", integrationsCopy.githubReturn.installed],
    ["github=error&reason=installation_already_linked", "error", integrationsCopy.githubReturn.alreadyLinked],
    ["github=error&reason=callback_failed&detail=boom", "error", integrationsCopy.githubReturn.failed],
  ] as const)("back from GitHub with ?%s: says so once, and clears the address", async (query, kind, message) => {
    const said = {
      success: vi.spyOn(toast, "success").mockImplementation(() => ""),
      error: vi.spyOn(toast, "error").mockImplementation(() => ""),
    };
    window.history.replaceState(null, "", `/integrations?${query}`);
    renderWithProviders(<Integrations />);
    await waitFor(() => expect(said[kind]).toHaveBeenCalledWith(message));
    expect(said.success.mock.calls.length + said.error.mock.calls.length).toBe(1);
    expect(window.location.search).toBe("");
  });

  // fails_when=a self-hosted admin cannot create the server's GitHub App from the page that connects it
  it("offers to create the GitHub App where the server can take one, and nowhere else", async () => {
    const heading = { name: integrationsCopy.githubApp.heading };
    const elsewhere = renderWithProviders(<Integrations />);
    await screen.findByLabelText(/search/i);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("heading", heading)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: integrationsCopy.githubApp.create })).not.toBeInTheDocument();
    elsewhere.unmount();

    githubApp = { configured: false, canRegister: true, appUrl: window.location.origin };
    renderWithProviders(<Integrations />);
    expect(await screen.findByRole("heading", heading)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: integrationsCopy.githubApp.create })).toBeEnabled();
  });

  // A toast is gone in a few seconds, and this line says what to clean up on GitHub.
  // fails_when=the line shows twice (on the page and as a toast), or not at all once the button is gone
  it.each([
    ["beside the button", true],
    ["alone, where the button is no longer offered", false],
  ])("back from GitHub with the app not set up: the line stays on the page, once, %s", async (_where, canRegister) => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    githubApp = { configured: !canRegister, canRegister, appUrl: window.location.origin };
    window.history.replaceState(null, "", "/integrations?github=error&reason=app_registration_failed");
    renderWithProviders(<Integrations />);
    expect(await screen.findByRole("alert")).toHaveTextContent(integrationsCopy.githubReturn.appFailed);
    await screen.findByLabelText(/search/i);
    expect(screen.getAllByText(integrationsCopy.githubReturn.appFailed)).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
    const button = screen.queryByRole("button", { name: integrationsCopy.githubApp.create });
    if (canRegister) expect(button).toBeEnabled();
    else expect(button).not.toBeInTheDocument();
  });

  it("holds that line until it knows whether the button comes with it", async () => {
    let answer = () => {};
    const asked = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("*/api/workspaces/:id/github/app", async () => {
        await asked;
        return HttpResponse.json({ success: true, data: { ...githubApp, configured: false, canRegister: true } });
      }),
    );
    window.history.replaceState(null, "", "/integrations?github=error&reason=app_registration_failed");
    renderWithProviders(<Integrations />);
    await screen.findByLabelText(/search/i);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    answer();
    expect(await screen.findByRole("alert")).toHaveTextContent(integrationsCopy.githubReturn.appFailed);
  });

  it("keeps an install that failed out of the setup's own line", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    githubApp = { configured: false, canRegister: true, appUrl: window.location.origin };
    window.history.replaceState(null, "", "/integrations?github=error&reason=callback_failed");
    renderWithProviders(<Integrations />);
    expect(await screen.findByRole("button", { name: integrationsCopy.githubApp.create })).toBeEnabled();
    expect(error).toHaveBeenCalledWith(integrationsCopy.githubReturn.failed);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says nothing about GitHub on an ordinary visit", async () => {
    const success = vi.spyOn(toast, "success").mockImplementation(() => "");
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    renderWithProviders(<Integrations />);
    await screen.findByLabelText(/search/i);
    expect(success).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  // The signals read is admin-only on the server: a member's request answers 403.
  it("asks for the workspace's signals when the viewer is an admin", async () => {
    renderWithProviders(<Integrations />);
    await waitFor(() => expect(signalsAsked).toBe(1));
  });

  it("does not ask for them when the viewer is a member", async () => {
    authState.role = "editor";
    renderWithProviders(<Integrations />);
    // The catalog has loaded, so every request the page makes on mount has gone out.
    await screen.findByLabelText(/search/i);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(signalsAsked).toBe(0);
  });
});
