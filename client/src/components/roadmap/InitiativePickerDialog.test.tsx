import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import { renderWithProviders } from "@/test/test-utils";
import { InitiativePickerDialog } from "./InitiativePickerDialog";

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

/** Minimal Initiative shape returned by the list endpoint. */
function makeInitiative(overrides: { id: string; title: string }) {
  return {
    id: overrides.id,
    workspaceId: "ws1",
    teamId: "team1",
    title: overrides.title,
    description: null,
    ownerId: "u1",
    status: "in_progress",
    startDate: "2026-01-01",
    endDate: "2026-03-31",
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ownerName: "Sohaib Thiab",
    ownerAvatarUrl: null,
    assignees: [],
    keyResultIds: [],
    primaryKrTitle: null,
  };
}

const TARGET_ID = "init-target";
const ALPHA_ID = "init-alpha";
const BETA_ID = "init-beta";
const GAMMA_ID = "init-gamma";

const baseProps = {
  open: true,
  onOpenChange: vi.fn(),
  targetInitiativeId: TARGET_ID,
  workspaceId: "ws1",
};

describe("InitiativePickerDialog", () => {
  it("renders the search input and available initiatives when open", async () => {
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: TARGET_ID, title: "Target Initiative" }),
            makeInitiative({ id: ALPHA_ID, title: "Alpha Initiative" }),
            makeInitiative({ id: BETA_ID, title: "Beta Initiative" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
    );

    renderWithProviders(<InitiativePickerDialog {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    expect(
      await screen.findByPlaceholderText(/search initiatives/i),
    ).toBeInTheDocument();
    // Both non-target initiatives should appear.
    expect(await screen.findByText("Alpha Initiative")).toBeInTheDocument();
    expect(screen.getByText("Beta Initiative")).toBeInTheDocument();
    // Target itself must NOT appear.
    expect(
      screen.queryByText("Target Initiative"),
    ).not.toBeInTheDocument();
  });

  it("filters initiatives by title when text is entered", async () => {
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: ALPHA_ID, title: "Alpha Initiative" }),
            makeInitiative({ id: BETA_ID, title: "Beta Initiative" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
    );

    renderWithProviders(
      <InitiativePickerDialog
        {...baseProps}
        targetInitiativeId={GAMMA_ID}
      />,
      { queryClient: makeQueryClient() },
    );

    // Wait for list to load.
    expect(await screen.findByText("Alpha Initiative")).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/search initiatives/i);
    fireEvent.change(input, { target: { value: "beta" } });

    await waitFor(() => {
      expect(screen.queryByText("Alpha Initiative")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Beta Initiative")).toBeInTheDocument();
  });

  it("calls createInitiativeDependency.mutate with correct payload on select", async () => {
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: ALPHA_ID, title: "Alpha Initiative" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
      http.post(
        `/api/workspaces/ws1/initiatives/${TARGET_ID}/dependencies`,
        async ({ request }) => {
          const body = (await request.json()) as { fromInitiativeId: string };
          if (body.fromInitiativeId === ALPHA_ID) {
            return HttpResponse.json({ success: true, data: {
                id: "dep-1",
                workspaceId: "ws1",
                fromInitiativeId: ALPHA_ID,
                toInitiativeId: TARGET_ID,
                createdAt: new Date().toISOString(),
              } },
              { status: 201 },
            );
          }
          return HttpResponse.json({ error: "Bad request" }, { status: 400 });
        },
      ),
    );

    const onOpenChange = vi.fn();
    renderWithProviders(
      <InitiativePickerDialog
        {...baseProps}
        onOpenChange={onOpenChange}
      />,
      { queryClient: makeQueryClient() },
    );

    const item = await screen.findByText("Alpha Initiative");
    fireEvent.click(item);

    // After successful mutation, onOpenChange(false) should be called.
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("filters out self (targetInitiativeId === initiative.id)", async () => {
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: TARGET_ID, title: "I Am The Target" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [] }),
      ),
    );

    renderWithProviders(<InitiativePickerDialog {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    // Wait for query to resolve, then confirm self is absent.
    await waitFor(() => {
      expect(
        screen.queryByText("I Am The Target"),
      ).not.toBeInTheDocument();
    });
  });

  it("filters out an already-linked initiative (from direction)", async () => {
    // ALPHA_ID already blocks TARGET_ID — should not appear.
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: ALPHA_ID, title: "Already Linked Alpha" }),
            makeInitiative({ id: BETA_ID, title: "Beta Initiative" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [
          {
            id: "dep-existing",
            workspaceId: "ws1",
            fromInitiativeId: ALPHA_ID,
            toInitiativeId: TARGET_ID,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ] }),
      ),
    );

    renderWithProviders(<InitiativePickerDialog {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    // Beta should load, but Alpha should be filtered out (already linked).
    expect(await screen.findByText("Beta Initiative")).toBeInTheDocument();
    expect(
      screen.queryByText("Already Linked Alpha"),
    ).not.toBeInTheDocument();
  });

  it("filters out a cycle-causing initiative", async () => {
    // Existing edges: TARGET_ID → init-mid → ALPHA_ID. Adding ALPHA_ID →
    // TARGET_ID closes a cycle, though Alpha is not linked to the target
    // directly (a two-node cycle would be refused as already linked).
    server.use(
      http.get("/api/workspaces/ws1/initiatives", () =>
        HttpResponse.json({ success: true, data: {
          initiatives: [
            makeInitiative({ id: ALPHA_ID, title: "Cycle Alpha" }),
            makeInitiative({ id: BETA_ID, title: "Safe Beta" }),
          ],
        } }),
      ),
      http.get("/api/workspaces/ws1/initiative-dependencies", () =>
        HttpResponse.json({ success: true, data: [
          {
            id: "dep-existing",
            workspaceId: "ws1",
            fromInitiativeId: TARGET_ID,
            toInitiativeId: "init-mid",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "dep-existing-2",
            workspaceId: "ws1",
            fromInitiativeId: "init-mid",
            toInitiativeId: ALPHA_ID,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ] }),
      ),
    );

    renderWithProviders(<InitiativePickerDialog {...baseProps} />, {
      queryClient: makeQueryClient(),
    });

    // Safe Beta must be visible, cycle-causing Alpha must be absent.
    expect(await screen.findByText("Safe Beta")).toBeInTheDocument();
    expect(screen.queryByText("Cycle Alpha")).not.toBeInTheDocument();
  });
});
