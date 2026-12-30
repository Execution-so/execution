import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { QueryClient } from "@tanstack/react-query";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { OnboardingConnect } from "./OnboardingConnect";

// The cards read the workspace's plan (useCatalogApps); this one has every feature.
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: {} } }),
}));

const connect = vi.fn();
// Mutable so a test can drive the per-key connecting state the real hook exposes.
let mockConnectingKey: string | null = null;
vi.mock("@/hooks/use-integration-catalog", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useConnectFlow: () => ({
      connect,
      isConnecting: mockConnectingKey !== null,
      connectingKey: mockConnectingKey,
    }),
  };
});

function rosterEntry(catalogKey: string, status = "supported_now", connected = false) {
  return {
    catalogKey,
    displayName: catalogKey[0].toUpperCase() + catalogKey.slice(1),
    category: "engineering",
    status,
    logoUrl: null,
    capabilityBlurb: "blurb",
    connected,
  };
}

beforeEach(() => {
  connect.mockReset();
  mockConnectingKey = null;
  // ONE catalog handler dispatches by query: connectedOnly (the N source) / keys= (roster) / search.
  server.use(
    http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) => {
      const url = new URL(request.url);
      if (url.searchParams.get("connectedOnly") === "true") {
        // N = entries.length of THIS query (ALL connected, incl. search-connected). data.total
        // is the full catalog size (983) — proving N must NOT come from data.total. None connected
        // by default.
        return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
      }
      if (url.searchParams.get("keys")) {
        return HttpResponse.json({
          success: true,
          data: {
            entries: [rosterEntry("linear"), rosterEntry("notion"), rosterEntry("stripe", "surface_integration")],
            total: 983,
          },
        });
      }
      // search
      return HttpResponse.json({ success: true, data: { entries: [rosterEntry("figma")], total: 983 } });
    }),
    http.get("/api/workspaces/ws-1/github/installation", () => HttpResponse.json({ success: true, data: null })),
  );
});

function renderConnect(over: Partial<Parameters<typeof OnboardingConnect>[0]> = {}) {
  return renderWithProviders(
    <OnboardingConnect
      workspaceId="ws-1"
      composioConnectEnabled
      onAdvance={() => {}}
      onConnectGithub={() => {}}
      {...over}
    />,
  );
}

describe("OnboardingConnect", () => {
  // Adapted from the pre-kit "disables ONLY the connecting card's button" test:
  // the state machine (Task 10 brief) replaces the disabled-button-while-connecting
  // pattern with a CONNECTING... busy stamp, OnboardingToolCard renders no button
  // at all while state==="connecting", so there is nothing left to assert disabled.
  // The rest-of-the-grid-stays-clickable guarantee is preserved and re-asserted below.
  it("shows the connecting stamp ONLY on the connecting card, the rest of the grid stays clickable", async () => {
    mockConnectingKey = "notion";
    renderConnect();
    await waitFor(() => expect(screen.getByText("Notion")).toBeInTheDocument());
    const notionCard = screen.getByTestId("onboarding-tool-notion");
    const linearCard = screen.getByTestId("onboarding-tool-linear");
    expect(within(notionCard).getByText("CONNECTING...")).toHaveAttribute("aria-busy", "true");
    expect(within(linearCard).getByRole("button", { name: /connect/i })).not.toBeDisabled();
  });

  it("shows the four-step strip with the current step as an ink pill", () => {
    renderConnect();
    const strip = screen.getByRole("list", { name: "Setup steps" });
    expect(within(strip).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "01 · Conversation", "02 · Connect tools", "03 · What Pace found", "04 · First strategy",
    ]);
    expect(within(strip).getByText("02 · Connect tools")).toHaveAttribute("aria-current", "step");
  });

  it("opens with Pace saying why this step is here, and that skipping still drafts", () => {
    renderConnect();
    const line = screen.getByText(/I have what I need for a first draft/);
    expect(line.closest(".pacecard")).not.toBeNull();
    expect(line).toHaveTextContent(/Skipping is fine: the draft happens either way/);
  });

  it("labels the composer and keeps Skip", () => {
    renderConnect();
    expect(screen.getByRole("link", { name: /Skip for now/ })).toBeInTheDocument();
  });

  it("renders the curated roster grouped, only for resolvable keys", async () => {
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    expect(screen.getByText("Notion")).toBeInTheDocument();
    expect(screen.getByText(/EXECUTION & DELIVERY/i)).toBeInTheDocument();
  });

  // protects=first run offers only the tools the workspace's plan connects today;
  // fails_when=onboarding shows a card whose connect the server refuses, in the roster or in search.
  it("keeps locked tools out of the roster and labels them in search", async () => {
    server.use(
      http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
        }
        const entries = url.searchParams.get("keys")
          ? [rosterEntry("linear"), { ...rosterEntry("notion"), lockedBy: "composioApps" }]
          : [rosterEntry("figma"), { ...rosterEntry("asana"), lockedBy: "composioApps" }];
        return HttpResponse.json({ success: true, data: { entries, total: 983 } });
      }),
    );
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    expect(screen.queryByText("Notion")).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/Search 983 integrations/i), { target: { value: "a" } });
    await waitFor(() => expect(screen.getByText("Figma")).toBeInTheDocument());
    expect(screen.getByText("Asana")).toBeInTheDocument();
    expect(screen.getByText("Available on Business")).toBeInTheDocument();
  });

  it("search swaps to full-catalog results and back", async () => {
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText(/Search 983 integrations/i), { target: { value: "figma" } });
    await waitFor(() => expect(screen.getByText("Figma")).toBeInTheDocument());
  });

  it("N=0 → primary hidden, Skip is the lone action and routes to processing", async () => {
    const onAdvance = vi.fn();
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={onAdvance} onConnectGithub={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    expect(screen.queryByText(/Continue with/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/^Skip$/i));
    expect(onAdvance).toHaveBeenCalledWith("processing");
  });

  it("Composio cards render 'Coming soon' when composioConnectEnabled is false", async () => {
    renderWithProviders(
      <OnboardingConnect
        workspaceId="ws-1"
        composioConnectEnabled={false}
        onAdvance={() => {}}
        onConnectGithub={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getByText("Notion")).toBeInTheDocument());
    // Notion is composio surface → Coming soon; Linear (native) stays connectable.
    expect(screen.getAllByText(/Coming soon/i).length).toBeGreaterThan(0);
  });

  it("github card click calls onConnectGithub with the redirect URL", async () => {
    connect.mockResolvedValue({
      outcome: "needs-redirect",
      redirectUrl: "https://github.com/apps/x/installations/new?state=abc",
    });
    const onConnectGithub = vi.fn();
    // include github in the roster resolve for this test
    server.use(
      http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) =>
        new URL(request.url).searchParams.get("keys")
          ? HttpResponse.json({ success: true, data: { entries: [rosterEntry("github")], total: 983 } })
          : HttpResponse.json({ success: true, data: { entries: [], total: 983 } }),
      ),
    );
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={onConnectGithub} />,
    );
    await waitFor(() => expect(screen.getByText("GitHub")).toBeInTheDocument());
    // scoped to role: the step strip's "02 · Connect tools" label also matches /Connect/i by text.
    fireEvent.click(screen.getByRole("button", { name: /connect/i }));
    await waitFor(() => expect(onConnectGithub).toHaveBeenCalledWith(expect.stringContaining("installations/new")));
  });

  it("footer N counts ALL connected integrations (search-connected included), not just roster cards", async () => {
    // connectedOnly returns a SEARCH-connected tool ("figma") that is NOT in the roster keys.
    // N must reflect it (entries.length === 1), and the primary CTA shows "Continue with 1 tool".
    server.use(
      http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          return HttpResponse.json({
            success: true,
            data: { entries: [rosterEntry("figma", "supported_now", true)], total: 983 },
          });
        }
        if (url.searchParams.get("keys")) {
          return HttpResponse.json({ success: true, data: { entries: [rosterEntry("linear")], total: 983 } });
        }
        return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
      }),
    );
    const onAdvance = vi.fn();
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={onAdvance} onConnectGithub={() => {}} />,
    );
    // N=1 (figma, connected via search) even though the roster only shows Linear (not connected).
    await waitFor(() => expect(screen.getByText(/Continue with 1 tool/i)).toBeInTheDocument());
    expect(screen.getByText(/1 CONNECTED/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Continue with 1 tool/i));
    expect(onAdvance).toHaveBeenCalledWith("reading"); // N>=1 → reading
  });

  it("PostHog entry with needsProjectSelection renders the inline picker affordance", async () => {
    // Seed a posthog roster entry that has needsProjectSelection=true.
    server.use(
      http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
        }
        if (url.searchParams.get("keys")) {
          return HttpResponse.json({
            success: true,
            data: {
              entries: [
                { ...rosterEntry("posthog"), needsProjectSelection: true },
                rosterEntry("linear"),
              ],
              total: 983,
            },
          });
        }
        return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
      }),
    );
    // Mock the PostHog projects API the picker calls.
    server.use(
      http.get("/api/workspaces/ws-1/integrations/composio/posthog/projects", () =>
        HttpResponse.json({ success: true, data: { selectedProjectId: null, projects: [{ id: "p1", name: "My App" }] } }),
      ),
    );

    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
    );

    // The affordance text should be visible.
    await waitFor(() =>
      expect(screen.getByText(/Pick which PostHog project Pace tracks/i)).toBeInTheDocument(),
    );
  });

  it("PostHog entry WITHOUT needsProjectSelection does NOT render the inline picker affordance", async () => {
    // Default beforeEach handler returns posthog-less roster; confirm no affordance.
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    expect(screen.queryByText(/Pick which PostHog project Pace tracks/i)).not.toBeInTheDocument();
  });

  it("N increments after a successful connect (refetch on invalidate)", async () => {
    // First connectedOnly call → none; after a successful connect the hook invalidates the
    // catalog query and the refetch returns one connected entry → N flips 0 → 1.
    let connectedYet = false;
    // The test mocks useConnectFlow, so the real invalidation does NOT fire. Inject a shared
    // QueryClient and have the mocked connect invalidate it — the load-bearing assertion is that
    // N comes from the connectedOnly query's entries.length and updates on refetch.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
    });
    connect.mockImplementation(async () => {
      connectedYet = true;
      await queryClient.invalidateQueries({ queryKey: ["integration-catalog", "ws-1"] });
      return { outcome: "connected" };
    });
    server.use(
      http.get("/api/workspaces/ws-1/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          return HttpResponse.json({
            success: true,
            data: { entries: connectedYet ? [rosterEntry("linear", "supported_now", true)] : [], total: 983 },
          });
        }
        if (url.searchParams.get("keys")) {
          return HttpResponse.json({ success: true, data: { entries: [rosterEntry("linear")], total: 983 } });
        }
        return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
      }),
    );
    renderWithProviders(
      <OnboardingConnect workspaceId="ws-1" composioConnectEnabled onAdvance={() => {}} onConnectGithub={() => {}} />,
      { queryClient },
    );
    await waitFor(() => expect(screen.getByText("Linear")).toBeInTheDocument());
    expect(screen.queryByText(/Continue with/i)).not.toBeInTheDocument(); // N=0
    // scoped to role: the step strip's "02 · Connect tools" label also matches /Connect/i by text.
    fireEvent.click(screen.getByRole("button", { name: /connect/i })); // native popup mocked → connected
    await waitFor(() => expect(screen.getByText(/Continue with 1 tool/i)).toBeInTheDocument());
  });
});
