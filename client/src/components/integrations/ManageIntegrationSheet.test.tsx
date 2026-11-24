import { isCloud } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
// Sonner's <Toaster> is not mounted in the test provider, so toasts don't render
// in the DOM. We spy on the toast module instead.
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: { ...actual.toast, success: vi.fn(), error: vi.fn() } };
});
// The sheet reads the workspace's plan (useCatalogApps); this one has every feature.
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: {} } }),
}));
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { ManageIntegrationSheet } from "./ManageIntegrationSheet";
import type { CatalogEntryWire } from "@shared/integration-catalog";

const notionEntry: CatalogEntryWire = {
  catalogKey: "notion",
  displayName: "Notion",
  category: "productivity",
  status: "supported_now",
  logoUrl: null,
  capabilityBlurb: null,
  connected: true,
  connectedIntegrationId: "int-1",
  capabilities: ["Search pages"],
  deriveState: "ready",
};

describe("ManageIntegrationSheet", () => {
  it("shows disconnect with a confirm step and renders capability detail when present", async () => {
    // Silence any unhandled-request noise for mutations that won't fire here
    server.use(
      http.post("*/integrations/int-1/test", () => HttpResponse.json({ success: true })),
      http.delete("*/integrations/int-1", () => HttpResponse.json({ success: true })),
    );

    renderWithProviders(
      <ManageIntegrationSheet
        entry={notionEntry}
        workspaceId="ws-1"
        onOpenChange={() => {}}
      />,
    );

    // Header renders app name
    expect(screen.getByText("Notion")).toBeInTheDocument();

    // Capability detail rendered via CapabilityBlock
    expect(screen.getByText(/Search pages/)).toBeInTheDocument();

    // Disconnect requires a confirm step — no auto-execute
    await userEvent.click(screen.getByRole("button", { name: /disconnect/i }));
    expect(screen.getByRole("button", { name: /confirm/i })).toBeInTheDocument();
  });

  it("renders cleanly with no capabilities or deriveState (flag off)", () => {
    const minimal: CatalogEntryWire = {
      catalogKey: "notion",
      displayName: "Notion",
      category: "productivity",
      status: "supported_now",
      logoUrl: null,
      capabilityBlurb: null,
      connected: true,
      connectedIntegrationId: "int-2",
    };
    renderWithProviders(
      <ManageIntegrationSheet entry={minimal} workspaceId="ws-1" onOpenChange={() => {}} />,
    );
    expect(screen.getByText("Notion")).toBeInTheDocument();
    // Capability block is absent — no "Pace can explore" text
    expect(screen.queryByText(/Pace can explore/)).not.toBeInTheDocument();
  });

  it("renders nothing when entry is null (sheet closed state)", () => {
    const { container } = renderWithProviders(
      <ManageIntegrationSheet entry={null} workspaceId="ws-1" onOpenChange={() => {}} />,
    );
    // Sheet is closed — no content visible
    expect(screen.queryByText("Notion")).not.toBeInTheDocument();
    // The Sheet wrapper still renders (Radix portals), but no inner content
    expect(container).toBeTruthy();
  });

  it("shows native configure-in-settings placeholder for jira", () => {
    const jiraEntry: CatalogEntryWire = {
      catalogKey: "jira",
      displayName: "Jira",
      category: "engineering",
      status: "supported_now",
      logoUrl: null,
      capabilityBlurb: null,
      connected: true,
      connectedIntegrationId: "int-3",
    };
    renderWithProviders(
      <ManageIntegrationSheet entry={jiraEntry} workspaceId="ws-1" onOpenChange={() => {}} />,
    );
    expect(screen.getByText(/Configure in settings/i)).toBeInTheDocument();
  });

  it("Refresh shows error toast when connection test returns connected:false", async () => {
    // Sonner's <Toaster> is not mounted in renderWithProviders, so we assert on the
    // mocked toast.error spy (module-mocked at the top of this file).
    const { toast } = await import("sonner");

    server.use(
      http.post("*/integrations/int-1/test", () =>
        HttpResponse.json({ success: true, data: { connected: false, error: "Token expired" } }),
      ),
    );

    renderWithProviders(
      <ManageIntegrationSheet
        entry={notionEntry}
        workspaceId="ws-1"
        onOpenChange={() => {}}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /^refresh$/i }));

    // Expect toast.error called with the server-supplied error message.
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Token expired"),
    );
  });

  it("cancel button hides the confirm step", async () => {
    server.use(
      http.delete("*/integrations/int-1", () => HttpResponse.json({ success: true })),
    );
    renderWithProviders(
      <ManageIntegrationSheet entry={notionEntry} workspaceId="ws-1" onOpenChange={() => {}} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /disconnect/i }));
    expect(screen.getByRole("button", { name: /confirm/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.queryByRole("button", { name: /confirm/i })).not.toBeInTheDocument();
  });

  // ── PostHog project-picker surface inside the manage sheet ────────────────

  it.runIf(isCloud)("posthog entry with needsProjectSelection → PostHogProjectPicker renders its label text", async () => {
    const posthogEntry: CatalogEntryWire = {
      catalogKey: "posthog",
      displayName: "PostHog",
      category: "analytics",
      status: "supported_now",
      logoUrl: null,
      capabilityBlurb: null,
      connected: true,
      connectedIntegrationId: "int-ph",
      needsProjectSelection: true,
    };

    server.use(
      http.get("*/integrations/composio/posthog/projects", () =>
        HttpResponse.json({ success: true, data: {
          selectedProjectId: null,
          projects: [{ id: "42", name: "Velocity App" }],
        } }),
      ),
    );

    renderWithProviders(
      <ManageIntegrationSheet entry={posthogEntry} workspaceId="ws-1" onOpenChange={() => {}} />,
    );

    // PostHogProjectPicker renders its label question once projects load
    await waitFor(() =>
      expect(screen.getByText(/Which PostHog project/)).toBeInTheDocument(),
    );
  });

  const savedPosthog: CatalogEntryWire = {
    catalogKey: "posthog",
    displayName: "PostHog",
    category: "analytics",
    status: "supported_now",
    logoUrl: null,
    capabilityBlurb: null,
    connected: true,
    connectedIntegrationId: "int-ph",
  };

  it.runIf(isCloud)("posthog with a saved project → the picker still shows, plain, with that project selected", async () => {
    server.use(
      http.get("*/integrations/composio/posthog/projects", () =>
        HttpResponse.json({ success: true, data: {
          selectedProjectId: "42",
          projects: [{ id: "7", name: "Sandbox" }, { id: "42", name: "Velocity App" }],
        } }),
      ),
    );

    renderWithProviders(
      <ManageIntegrationSheet entry={savedPosthog} workspaceId="ws-1" workspaceRole="admin" onOpenChange={() => {}} />,
    );

    const select = (await screen.findByLabelText("PostHog project")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("42"));
    // Plain: the amber box and its question belong to "no project chosen yet".
    expect(select.closest("section")!.style.background).toBe("");
    expect(screen.queryByText(/Which PostHog project/)).not.toBeInTheDocument();
  });

  it.runIf(isCloud)("a viewer gets no picker, and a line that says who can choose while none is chosen", () => {
    const { rerender } = renderWithProviders(
      <ManageIntegrationSheet entry={savedPosthog} workspaceId="ws-1" workspaceRole="viewer" onOpenChange={() => {}} />,
    );
    expect(screen.queryByText(/PostHog project/)).not.toBeInTheDocument();

    rerender(
      <ManageIntegrationSheet
        entry={{ ...savedPosthog, needsProjectSelection: true }}
        workspaceId="ws-1"
        workspaceRole="viewer"
        onOpenChange={() => {}}
      />,
    );
    expect(screen.getByText(/No PostHog project is chosen yet/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
