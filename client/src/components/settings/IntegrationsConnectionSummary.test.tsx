import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { IntegrationsConnectionSummary } from "./IntegrationsConnectionSummary";

const wsId = "ws-1";

beforeEach(() => {
  // AuthProvider gate — same pattern as Task 4/5 tests.
  localStorage.setItem("accessToken", "test-token");
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: { user: { id: "u1", email: "u@x.com" }, workspaces: [] } }),
    ),
  );
});

describe("IntegrationsConnectionSummary", () => {
  it("shows the empty sentence and a Manage sources link when no integrations are active", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/integrations`, () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
    );
    renderWithProviders(<IntegrationsConnectionSummary workspaceId={wsId} />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    expect(await screen.findByText(/No sources yet\. Pace reads more with each one\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /manage sources/i })).toHaveAttribute(
      "href",
      "/integrations",
    );
  });

  it("renders one row per active integration with its name and sync recency", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/integrations`, () =>
        HttpResponse.json({
          success: true,
          data: [
            { id: "1", integrationType: "linear", integrationName: null, status: "active", lastSyncedAt: new Date().toISOString() },
            { id: "2", integrationType: "slack", integrationName: null, status: "active", lastSyncedAt: null },
          ],
        }),
      ),
    );
    renderWithProviders(<IntegrationsConnectionSummary workspaceId={wsId} />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    expect(await screen.findByText("Linear")).toBeInTheDocument();
    expect(screen.getByText("Slack")).toBeInTheDocument();
    expect(screen.getByText(/Synced/)).toBeInTheDocument();
    expect(screen.getByText("Not synced yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Revoke" })).toHaveLength(2);
  });

  it("Revoke confirms, then DELETEs the integration", async () => {
    let deleted = "";
    server.use(
      http.get(`/api/workspaces/${wsId}/integrations`, () =>
        HttpResponse.json({
          success: true,
          data: [{ id: "1", integrationType: "linear", integrationName: null, status: "active", lastSyncedAt: null }],
        }),
      ),
      http.delete(`/api/workspaces/${wsId}/integrations/1`, () => {
        deleted = "1";
        return HttpResponse.json({ success: true });
      }),
    );
    renderWithProviders(<IntegrationsConnectionSummary workspaceId={wsId} />, {
      withAuth: true,
      queryClient: makeTestClient(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, revoke" }));
    await waitFor(() => expect(deleted).toBe("1"));
  });
});
