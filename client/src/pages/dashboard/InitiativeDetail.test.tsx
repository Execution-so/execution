import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import InitiativeDetail from "./InitiativeDetail";

// `useInitiative` (and the rail/body sub-components that share its query key)
// rely on the default queryFn from the production QueryClient. The shared
// `renderWithProviders` builds a fresh client without one, so wire it up here.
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

// AppLayout pulls in real auth + lazy chunks. For a focused orchestrator test,
// pass children straight through and stub out the Pace context hook.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// useAuth supplies the workspace id + a current user. Provide just enough
// surface for the orchestrator + the children it composes.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: { id: "ws1", name: "Acme", slug: "acme", avatarUrl: null, plan: "pro_plus", role: "owner" },
    user: { id: "u1", email: "u@example.com", fullName: "Test User", avatarUrl: null },
    activeTeamId: null,
    workspaceTeams: [],
    myTeams: [],
    accessToken: "token",
    isLoading: false,
    isAuthenticated: true,
  }),
}));

// TopbarSlot is rendered by InitiativeHero; it requires its provider context.
// Wrap the orchestrator in a provider so the slot mounts somewhere it can
// register without error.
vi.mock("@/components/shell/TopbarSlot", async () => {
  const actual = await vi.importActual<typeof import("@/components/shell/TopbarSlot")>(
    "@/components/shell/TopbarSlot",
  );
  return {
    ...actual,
    // Render slot children inline so consumers don't blow up looking for the
    // provider portal target.
    TopbarSlot: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});

describe("InitiativeDetail (orchestrator)", () => {
  it("renders skeleton during load", () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", async () => {
        // Hold the request open so the query stays in `isLoading`.
        await new Promise(() => {});
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    renderWithProviders(<InitiativeDetail />, {
      initialPath: "/initiatives/i1",
      queryClient: makeQueryClient(),
    });
    expect(screen.getByTestId("initiative-skeleton")).toBeInTheDocument();
  });

  it("renders 404 when initiative not found", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({}, { status: 404 }),
      ),
    );
    renderWithProviders(<InitiativeDetail />, {
      initialPath: "/initiatives/missing",
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText(/isn't here/i)).toBeInTheDocument();
  });

  it("renders hero + body sections + rail when loaded", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: loadedInitiativePayload }),
      ),
    );
    renderWithProviders(<InitiativeDetail />, {
      initialPath: "/initiatives/i1",
      queryClient: makeQueryClient(),
    });
    // Title appears in both the breadcrumb and the h1; either render proves
    // the hero is mounted with the loaded data.
    const matches = await screen.findAllByText("Improve checkout");
    expect(matches.length).toBeGreaterThan(0);
    expect(screen.getByTestId("initiative-rail")).toBeInTheDocument();
  });

  it("a linked Key Result nobody measured shows no baseline yet on the page, never 0 or 0%", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({
          success: true,
          data: {
            ...loadedInitiativePayload,
            kr: { id: "k1", title: "Triple weekly active users", status: "not_started", progressPercent: 0, currentValue: null, baseline: null, target: "900", unit: "users" },
          },
        }),
      ),
    );
    renderWithProviders(<InitiativeDetail />, {
      initialPath: "/initiatives/i1",
      queryClient: makeQueryClient(),
    });
    const rail = await screen.findByTestId("initiative-rail");
    expect(await within(rail).findByText("No baseline yet")).toBeInTheDocument();
    expect(screen.queryByText(/\b0%/)).toBeNull();
  });

  it("kebab menu opens AlertDialog and confirms Mark Completed via API", async () => {
    let patchedStatus: string | null = null;
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: loadedInitiativePayload }),
      ),
      http.patch("/api/workspaces/:wsId/initiatives/:id", async ({ request }) => {
        const body = (await request.json()) as { status?: string };
        patchedStatus = body.status ?? null;
        return HttpResponse.json({ success: true });
      }),
    );

    const user = userEvent.setup();
    renderWithProviders(<InitiativeDetail />, {
      initialPath: "/initiatives/i1",
      queryClient: makeQueryClient(),
    });

    // Wait for the hero to render before driving the kebab.
    const titles = await screen.findAllByText("Improve checkout");
    expect(titles.length).toBeGreaterThan(0);

    // Click the kebab. Hero exposes it via aria-label="More options".
    await user.click(screen.getByRole("button", { name: /more options/i }));

    // Click "Mark as Completed" in the dropdown.
    await user.click(await screen.findByText(/mark as completed/i));

    // AlertDialog should appear with the confirmation copy.
    expect(await screen.findByText(/mark as completed\?/i)).toBeInTheDocument();

    // Confirm — the action button is the literal "Mark Completed".
    await user.click(screen.getByRole("button", { name: /^mark completed$/i }));

    await waitFor(() => expect(patchedStatus).toBe("completed"));
  });

  it("kebab → Delete → confirm fires DELETE and navigates to /initiatives", async () => {
    let deleteCalled = false;
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: loadedInitiativePayload }),
      ),
      http.delete("/api/workspaces/:wsId/initiatives/:id", () => {
        deleteCalled = true;
        return HttpResponse.json({ success: true });
      }),
    );

    // renderWithProviders' built-in memoryLocation hook isn't externally readable.
    // Build a one-off Router wrapper here so we can observe wouter's setLocation
    // calls via a captured location-spy component mounted as a sibling.
    const { hook } = memoryLocation({ path: "/initiatives/i1" });
    let observedLocation = "/initiatives/i1";
    function LocationSpy() {
      const [loc] = useLocation();
      observedLocation = loc;
      return null;
    }
    const qc = makeQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <Router hook={hook}>
          <LocationSpy />
          {children}
        </Router>
      </QueryClientProvider>
    );

    const user = userEvent.setup();
    render(<InitiativeDetail />, { wrapper });

    // Wait for the hero so the kebab is in the DOM.
    const titles = await screen.findAllByText("Improve checkout");
    expect(titles.length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /more options/i }));
    await user.click(await screen.findByText(/delete initiative/i));

    // AlertDialog confirms — destructive action button labelled exactly "Delete".
    expect(await screen.findByText(/delete this initiative\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^delete$/i }));

    // DELETE call landed.
    await waitFor(() => expect(deleteCalled).toBe(true));
    // setLocation("/initiatives") landed too — observe via the LocationSpy.
    await waitFor(() => expect(observedLocation).toBe("/initiatives"));
  });
});

// Shared loaded-state payload used by the loaded-render and kebab-flow tests.
// Keep in sync with the InitiativeDetail GET response shape.
const loadedInitiativePayload = {
  initiative: {
    id: "i1",
    title: "Improve checkout",
    status: "in_progress",
    endDate: "2026-12-31",
    startDate: "2026-01-01",
    blockerReason: null,
    ownerId: "u1",
    description: null,
    externalLink: null,
  },
  kr: null,
  owner: null,
  keyResultIds: [],
  tags: [],
  comments: [],
  assignees: [],
};
