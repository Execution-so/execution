import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import { InitiativeRailSettings } from "./InitiativeRailSettings";

const auth = vi.hoisted(() => ({ role: "editor" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws1", role: auth.role } }),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "returnNull" }) },
      mutations: { retry: false },
    },
  });
}

describe("InitiativeRailSettings", () => {
  it("snaps Select back to current status when PATCH returns 500 (no optimistic flip)", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: {
            id: "i1",
            status: "in_progress",
            endDate: "2026-04-30",
            blockerReason: null,
          },
        } }),
      ),
      http.patch("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ error: "x" }, { status: 500 }),
      ),
    );
    renderWithProviders(
      <InitiativeRailSettings workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    fireEvent.click(await screen.findByRole("combobox", { name: /status/i }));
    fireEvent.click(screen.getByText(/Completed/));
    // Because Select is bound to initiative.status (server-of-record), and the
    // PATCH failed without invalidating, the trigger should still show "Active".
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /status/i })).toHaveTextContent(/Active/),
    );
  });

  it("status → blocked reveals required textarea + saves blockerReason on submit", async () => {
    let captured: any = null;
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: {
            id: "i1",
            status: "in_progress",
            endDate: "2026-04-30",
            blockerReason: null,
          },
        } }),
      ),
      http.patch("/api/workspaces/:wsId/initiatives/:id", async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ success: true, data: { ok: true } });
      }),
    );
    renderWithProviders(
      <InitiativeRailSettings workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    fireEvent.click(await screen.findByRole("combobox", { name: /status/i }));
    fireEvent.click(screen.getByText(/Blocked/));
    const textarea = await screen.findByLabelText(/Why is this blocked/i);
    fireEvent.change(textarea, { target: { value: "API rate limited" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => {
      expect(captured?.status).toBe("blocked");
      expect(captured?.blockerReason).toBe("API rate limited");
    });
  });

  function serveInitiative(weight: string) {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1", status: "in_progress", endDate: "2026-04-30", blockerReason: null, weight },
        } }),
      ),
    );
  }

  it("an editor saves a weight as a number", async () => {
    auth.role = "editor";
    serveInitiative("1.00");
    let captured: any = null;
    server.use(
      http.patch("/api/workspaces/:wsId/initiatives/:id", async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ success: true, data: { ok: true } });
      }),
    );
    renderWithProviders(
      <InitiativeRailSettings workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    const field = await screen.findByLabelText("Weight");
    expect(field).toHaveValue(1);
    fireEvent.change(field, { target: { value: "2.5" } });
    fireEvent.blur(field);
    await waitFor(() => expect(captured).toEqual({ weight: 2.5 }));
  });

  it("a viewer sees the weight, never the field", async () => {
    auth.role = "viewer";
    serveInitiative("2.50");
    renderWithProviders(
      <InitiativeRailSettings workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    expect(await screen.findByText("2.5")).toBeInTheDocument();
    expect(screen.getByText("Weight")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    auth.role = "editor";
  });
});
