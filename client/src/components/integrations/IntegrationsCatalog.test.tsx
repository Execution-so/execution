import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { http, HttpResponse, delay } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { IntegrationsCatalog } from "./IntegrationsCatalog";

// The catalog reads the workspace's plan (useCatalogApps); this one has every feature.
vi.mock("@/context/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/AuthContext")>()),
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: {} } }),
}));

const hub = { catalogKey: "hubspot", displayName: "HubSpot", category: "crm", status: "supported_now", logoUrl: null, capabilityBlurb: "deals", connected: false };
const notion = { catalogKey: "notion", displayName: "Notion", category: "productivity", status: "supported_now", logoUrl: null, capabilityBlurb: "docs", connected: false };
const metabase = { catalogKey: "metabase", displayName: "Metabase", category: "analytics", status: "surface_integration", logoUrl: null, capabilityBlurb: "dashboards", connected: false };

describe("IntegrationsCatalog", () => {
  it("renders tiles and the 'Search N integrations' label from total", async () => {
    server.use(http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [hub, notion], total: 1043 } })));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());
    expect(screen.getByPlaceholderText(/Search 1,043 integrations/i)).toBeInTheDocument();
  });

  it("typing a search re-queries with the search param", async () => {
    let lastUrl = "";
    server.use(http.get("*/integrations/catalog", ({ request }) => { lastUrl = request.url; return HttpResponse.json({ success: true, data: { entries: [hub], total: 1 } }); }));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText(/Search/i), { target: { value: "hub" } });
    await waitFor(() => expect(lastUrl).toContain("search=hub"));
  });

  // ── Section states ─────────────────────────────────────────────────────────

  it("(12) loading renders skeleton tiles, no 'Loading…' text", async () => {
    server.use(
      http.get("*/integrations/catalog", async () => {
        await delay(50);
        return HttpResponse.json({ success: true, data: { entries: [hub], total: 1 } });
      }),
    );
    const { container } = renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    // Skeleton tiles present while loading, no bare "Loading…" text.
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-testid="catalog-skeleton-tile"]').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());
  });

  it("(13) zero results → Pace-voiced empty state + Clear search resets input", async () => {
    server.use(http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [], total: 1200 } })));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    // Type a search that yields nothing.
    fireEvent.change(screen.getByPlaceholderText(/Search/i), { target: { value: "zzzznope" } });
    await waitFor(() =>
      expect(screen.getByText(/Nothing in the catalog matches "zzzznope"/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Pace's catalog covers 1,200 tools/)).toBeInTheDocument();
    // Clear search button resets the input.
    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    await waitFor(() =>
      expect((screen.getByPlaceholderText(/Search/i) as HTMLInputElement).value).toBe(""),
    );
  });

  it("(14) error → 'Couldn't load integrations.' + Retry refetches", async () => {
    let attempt = 0;
    server.use(
      http.get("*/integrations/catalog", () => {
        attempt += 1;
        if (attempt === 1) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
        return HttpResponse.json({ success: true, data: { entries: [hub], total: 1 } });
      }),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load integrations\./)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());
  });

  it("(13b) category-only filter → category empty state + 'Clear filters' resets both search and category", async () => {
    // Initial load returns entries; after category filter → returns empty.
    server.use(
      http.get("*/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("category") === "analytics") {
          return HttpResponse.json({ success: true, data: { entries: [], total: 989 } });
        }
        return HttpResponse.json({ success: true, data: { entries: [hub, notion], total: 989 } });
      }),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    // Wait for initial tiles to load.
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());

    // Click the "Analytics" category chip.
    fireEvent.click(screen.getByRole("button", { name: /analytics/i }));

    // Empty state for category-only filter.
    await waitFor(() =>
      expect(screen.getByText(/Nothing in the catalog matches the selected category/)).toBeInTheDocument(),
    );
    // Must NOT show the search-empty copy.
    expect(screen.queryByText(/Nothing in the catalog matches "/)).not.toBeInTheDocument();
    expect(screen.getByText(/Pace's catalog covers 989 tools/)).toBeInTheDocument();
    // Ghost button says "Clear filters".
    const clearBtn = screen.getByRole("button", { name: /clear filters/i });
    expect(clearBtn).toBeInTheDocument();

    // Clicking "Clear filters" resets category back to "all" (tiles reappear).
    fireEvent.click(clearBtn);
    await waitFor(() => expect(screen.getByText("HubSpot")).toBeInTheDocument());
    // The "All" category chip should now be active (visually distinct by being re-selected).
    expect(screen.queryByText(/clear filters/i)).not.toBeInTheDocument();
  });

  it("BROWSE groups its apps under category headers: alphabetical, other last, none for a category with no app there", async () => {
    const zed = { ...metabase, catalogKey: "zed", displayName: "Zed", category: "other" };
    const figma = { ...metabase, catalogKey: "figma", displayName: "Figma", category: "design" };
    server.use(
      http.get("*/integrations/catalog", () =>
        // hub is crm, and Recommended holds it, so Browse has no crm header.
        HttpResponse.json({ success: true, data: { entries: [hub, zed, figma, metabase], total: 4 } }),
      ),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    const browse = (await screen.findByText("BROWSE")).closest("section")!;
    const headers = within(browse).getAllByRole("heading");
    expect(headers.map((h) => h.textContent)).toEqual(["analytics", "design", "other"]);
    // Each app sits under its own header.
    expect(within(headers[1].parentElement!.parentElement!).getByText("Figma")).toBeInTheDocument();
    expect(within(headers[1].parentElement!.parentElement!).queryByText("Metabase")).not.toBeInTheDocument();
  });

  it("(15) supported_now apps appear under RECOMMENDED; surface_integration under BROWSE; no old Verified header", async () => {
    server.use(
      http.get("*/integrations/catalog", () =>
        HttpResponse.json({ success: true, data: { entries: [hub, notion, metabase], total: 3 } }),
      ),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    // RECOMMENDED section is present (hub and notion are supported_now, not connected)
    await waitFor(() => expect(screen.getByText("RECOMMENDED")).toBeInTheDocument());
    // BROWSE section is present (metabase is surface_integration)
    expect(screen.getByText("BROWSE")).toBeInTheDocument();
    // Old Verified integrations header must be gone.
    expect(screen.queryByText(/Verified integrations/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Hand-tested by the Pace team/)).not.toBeInTheDocument();
    // ★ Recommended heading must be gone.
    expect(screen.queryByText(/★ Recommended/)).not.toBeInTheDocument();
    // All apps appear.
    expect(screen.getByText("HubSpot")).toBeInTheDocument();
    expect(screen.getByText("Notion")).toBeInTheDocument();
    expect(screen.getByText("Metabase")).toBeInTheDocument();
  });

  it("category chips are a horizontal-scroll row with aria-pressed", async () => {
    server.use(http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [hub, notion], total: 1043 } })));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    const all = await screen.findByRole("button", { name: "All" });
    expect(all).toHaveAttribute("aria-pressed", "true"); // default active
    const eng = screen.getByRole("button", { name: /engineering/i });
    expect(eng).toHaveAttribute("aria-pressed", "false");
  });

  // fails_when=a catalog that is all on screen (a self-hosted server's three
  // apps) still gets nine category chips with nothing to filter
  it("shows no category chips when the whole catalog is on screen", async () => {
    server.use(http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [hub, notion], total: 2 } })));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await screen.findAllByText("HubSpot");
    expect(screen.queryByRole("tablist", { name: "Filter by category" })).toBeNull();
  });

  it("first-time empty leads with a Pace-voiced intro, no empty Connected block", async () => {
    // MSW returns only not-connected connectable entries (so connected partition is empty)
    server.use(http.get("*/integrations/catalog", () =>
      HttpResponse.json({ success: true, data: { entries: [
        { catalogKey: "jira", displayName: "Jira", category: "engineering", status: "supported_now", logoUrl: null, capabilityBlurb: null, connected: false },
        { catalogKey: "notion", displayName: "Notion", category: "productivity", status: "surface_integration", logoUrl: null, capabilityBlurb: null, connected: false },
      ], total: 2 } })));
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText(/grounds every plan in what's actually happening/i)).toBeInTheDocument());
    expect(screen.queryByText(/^CONNECTED$/)).not.toBeInTheDocument();
  });

  // ── Fix 1: GitHub needs-redirect ──────────────────────────────────────────

  describe("GitHub needs-redirect connect", () => {
    // Mock window.location.assign so jsdom doesn't complain about navigation.
    let assignMock: ReturnType<typeof vi.fn>;
    const originalLocation = window.location;

    beforeEach(() => {
      assignMock = vi.fn();
      Object.defineProperty(window, "location", {
        value: { ...originalLocation, assign: assignMock },
        writable: true,
        configurable: true,
      });
    });

    afterEach(() => {
      Object.defineProperty(window, "location", {
        value: originalLocation,
        writable: true,
        configurable: true,
      });
      vi.restoreAllMocks();
    });

    it("full-page-redirects when connect returns needs-redirect outcome", async () => {
      const githubEntry = {
        catalogKey: "github",
        displayName: "GitHub",
        category: "engineering",
        status: "supported_now",
        logoUrl: null,
        capabilityBlurb: null,
        connected: false,
      };

      // Serve a catalog with one GitHub entry (supported_now → connectable → opens modal).
      server.use(
        http.get("*/integrations/catalog", () =>
          HttpResponse.json({ success: true, data: { entries: [githubEntry], total: 1 } }),
        ),
        // Mock the GitHub install-url endpoint so useConnectFlow.connectGithub resolves.
        http.get("*/github/install-url", () =>
          HttpResponse.json({ success: true, data: { url: "https://github.test/install" } }),
        ),
      );

      renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);

      // Wait for the tile to render.
      await waitFor(() => expect(screen.getByText("GitHub")).toBeInTheDocument());

      // Click the Connect button on the GitHub tile to open the modal.
      const connectBtn = screen.getByRole("button", { name: /connect/i });
      fireEvent.click(connectBtn);

      // The modal should open — find the confirm button ("Connect via OAuth").
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /connect via oauth/i })).toBeInTheDocument(),
      );

      // Click confirm — this fires handleConfirmConnect which calls connect(entry).
      fireEvent.click(screen.getByRole("button", { name: /connect via oauth/i }));

      // The needs-redirect branch must call window.location.assign with the install URL.
      await waitFor(() =>
        expect(assignMock).toHaveBeenCalledWith("https://github.test/install"),
      );
    });
  });

  it("connected app appears exactly once under CONNECTED section (dedupe guard)", async () => {
    const linear = { catalogKey: "linear", displayName: "Linear", category: "engineering", status: "supported_now", logoUrl: null, capabilityBlurb: "issues", connected: true };
    const jira = { catalogKey: "jira", displayName: "Jira", category: "engineering", status: "supported_now", logoUrl: null, capabilityBlurb: "tickets", connected: false };

    server.use(
      http.get("*/integrations/catalog", () =>
        HttpResponse.json({ success: true, data: { entries: [linear, jira, notion], total: 3 } }),
      ),
    );

    renderWithProviders(
      <IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />,
    );

    // Wait for the catalog to load.
    await waitFor(() => expect(screen.getByText("CONNECTED")).toBeInTheDocument());

    // Linear appears exactly once (dedupe regression guard).
    const linearTiles = screen.getAllByTestId("catalog-tile-linear");
    expect(linearTiles).toHaveLength(1);

    // Assert section placement: linear must be inside the CONNECTED section and
    // NOT inside the RECOMMENDED section. We scope with within() on each <section>
    // element (the immediate parent of each SectionLabel).
    const connectedSection = screen.getByText("CONNECTED").closest("section")!;
    const recommendedSection = screen.getByText("RECOMMENDED").closest("section")!;

    expect(within(connectedSection).getByTestId("catalog-tile-linear")).toBeInTheDocument();
    expect(within(recommendedSection).queryByTestId("catalog-tile-linear")).toBeNull();

    // RECOMMENDED has jira and notion (supported_now, not connected).
    expect(screen.getByText("Jira")).toBeInTheDocument();
    expect(screen.getByText("Notion")).toBeInTheDocument();
  });

  it("shows ALL connected apps — even one that sorts beyond the 60-row browse page", async () => {
    // Repro of the prod bug: Google Drive is a connected surface_integration that
    // sorts alphabetically past the limit-60 browse page, so it never appears in
    // the paginated list. The CONNECTED section must come from a dedicated
    // connectedOnly query, not from partitioning the browse page.
    const notionConn = { ...notion, connected: true };
    const googledrive = { catalogKey: "googledrive", displayName: "Google Drive", category: "productivity", status: "surface_integration", logoUrl: null, capabilityBlurb: "files", connected: true };
    server.use(
      http.get("*/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          // Authoritative connected list (server filters to connected rows).
          return HttpResponse.json({ success: true, data: { entries: [notionConn, googledrive], total: 2 } });
        }
        // Browse page (limit 60, connectable): Google Drive is past the page → ABSENT.
        return HttpResponse.json({ success: true, data: { entries: [notionConn, hub], total: 989 } });
      }),
    );

    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);

    await waitFor(() => expect(screen.getByText("CONNECTED")).toBeInTheDocument());
    const connectedSection = screen.getByText("CONNECTED").closest("section")!;
    // Google Drive — absent from the browse page — still shows as connected.
    expect(within(connectedSection).getByText("Google Drive")).toBeInTheDocument();
    expect(within(connectedSection).getByText("Notion")).toBeInTheDocument();
    // And it appears exactly once (not duplicated into Browse/Recommended).
    expect(screen.getAllByTestId("catalog-tile-googledrive")).toHaveLength(1);
    // The connected-AND-on-browse-page app also appears exactly once (dedup).
    expect(screen.getAllByTestId("catalog-tile-notion")).toHaveLength(1);
  });

  // ── Backlog 377: aria-live re-announce ─────────────────────────────────────

  it("(377) aria-live region announces both times on a second connect in one session", async () => {
    const jira = { catalogKey: "jira", displayName: "Jira", category: "engineering", status: "supported_now", logoUrl: null, capabilityBlurb: null, connected: false };
    server.use(
      http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [jira], total: 1 } })),
      http.post("*/integrations/jira/connect", () => HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira" } })),
    );
    const popup = { closed: false, close: vi.fn(), focus: vi.fn() } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(popup);

    const { container } = renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText("Jira")).toBeInTheDocument());

    async function connectOnce() {
      fireEvent.click(screen.getByRole("button", { name: /^connect$/i }));
      await waitFor(() => expect(screen.getByRole("button", { name: /connect via oauth/i })).toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: /connect via oauth/i }));
      await waitFor(() => expect(window.open).toHaveBeenCalled());
      act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: "integration-connected" } })); });
      await waitFor(() => expect(screen.getByText(/Jira connected/)).toBeInTheDocument());
    }

    const liveRegion = container.querySelector('[aria-live="polite"]')!;
    const seq = () => liveRegion.querySelector("[data-announce-seq]")?.getAttribute("data-announce-seq");

    await connectOnce();
    await waitFor(() => expect(seq()).toBe("1"));

    await connectOnce();
    // Same text both times, but the announcement sequence must move on (a fresh
    // keyed node, not a no-op React bail on an unchanged string) so screen
    // readers re-announce.
    await waitFor(() => expect(seq()).toBe("2"));
    expect(liveRegion.textContent).toBe("Jira connected");
  });

  // ── Backlog 362: Connecting label ───────────────────────────────────────────

  it("(362) tile Connect button shows 'Connecting…' while the popup/poll is in flight, then restores on cancel", async () => {
    const jira = { catalogKey: "jira", displayName: "Jira", category: "engineering", status: "supported_now", logoUrl: null, capabilityBlurb: null, connected: false };
    server.use(
      http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [jira], total: 1 } })),
      http.post("*/integrations/jira/connect", () => HttpResponse.json({ success: true, data: { authUrl: "https://oauth.example/jira" } })),
    );
    const popup = { closed: false, close: vi.fn(), focus: vi.fn() } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(popup);

    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText("Jira")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^connect$/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /connect via oauth/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /connect via oauth/i }));
    await waitFor(() => expect(window.open).toHaveBeenCalled());

    // Popup is open, poll in flight - the tile's own Connect button (behind the
    // modal) should already read "Connecting…" and be disabled.
    const tile = screen.getByTestId("catalog-tile-jira");
    const tileConnectBtn = await within(tile).findByRole("button", { name: /connecting/i });
    expect(tileConnectBtn).toBeDisabled();

    // Cancel closes the modal and aborts the connect - label restores.
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(within(tile).getByRole("button", { name: /^connect$/i })).toBeEnabled());
  });

  // protects=the first paid moment: a tool the plan does not connect says which plan does, and its button never starts a connect;
  // fails_when=a locked tile reads "Connect", opens the OAuth dialog, or posts a connect the server answers with 403.
  it("a tool the plan does not connect names the plan and skips the connect dialog", async () => {
    const slack = { catalogKey: "slack", displayName: "Slack", category: "communication", status: "supported_now", logoUrl: null, capabilityBlurb: null, connected: false, lockedBy: "slackBot" };
    let posted = false;
    server.use(
      http.get("*/integrations/catalog", () => HttpResponse.json({ success: true, data: { entries: [slack, hub], total: 2 } })),
      http.post("*/integrations/slack/connect", () => { posted = true; return HttpResponse.json({ success: true, data: {} }); }),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.getByText("Slack")).toBeInTheDocument());

    const tile = screen.getByTestId("catalog-tile-slack");
    fireEvent.click(within(tile).getByRole("button", { name: "Connect on Team" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: /connect via oauth/i })).toBeNull();
    expect(posted).toBe(false);
    // A tool the plan connects keeps the plain label.
    expect(within(screen.getByTestId("catalog-tile-hubspot")).getByRole("button", { name: "Connect" })).toBeInTheDocument();
  });

  it("requests the connected list at the max limit (defends >100 connected apps)", async () => {
    // The connectedOnly query must NOT inherit the default 100-row cap, else it
    // re-creates the very pagination bug this fix closes (just past row 100).
    let connectedUrl = "";
    server.use(
      http.get("*/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          connectedUrl = request.url;
          return HttpResponse.json({ success: true, data: { entries: [], total: 0 } });
        }
        return HttpResponse.json({ success: true, data: { entries: [hub], total: 1 } });
      }),
    );
    renderWithProviders(<IntegrationsCatalog workspaceId="ws-1" workspaceRole="owner" />);
    await waitFor(() => expect(connectedUrl).toContain("connectedOnly=true"));
    expect(connectedUrl).toContain("limit=200");
  });
});
