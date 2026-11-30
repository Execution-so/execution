import { isCloud } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw-server";
import { render, renderWithProviders, screen, fireEvent, waitFor, within, cleanup } from "@/test/test-utils";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/context/AuthContext";
import { AppLayout } from "./AppLayout";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn(), identify: vi.fn() } }));
vi.mock("@/components/PaceChatWidget", () => ({ PaceChatWidget: () => null }));
vi.mock("@/components/onboarding/FirstTimeTour", () => ({ FirstTimeTour: () => null }));
vi.mock("@/components/coachmarks/SurfaceCoachmarks", () => ({ SurfaceCoachmarks: () => null }));

const user = { id: "u1", email: "dana@example.com", fullName: "Dana Rivera", isSystemAdmin: false, avatarUrl: null };
const workspace = { id: "w1", name: "Scenario", subscriptionTier: "pro_plus", plan: "pro_plus", trialEndsAt: null, onboardingCompleted: true };
const teams = [
  { id: "t1", name: "Company", isDefault: true, color: "#5B2AC4" },
  { id: "t2", name: "Engineering", isDefault: false, color: "#2F6B4F" },
];
const nudge = { id: "n1", text: "Enterprise onboarding hasn't had a commit in 12 days.", severity: "red", entityType: "driftFinding", entityId: "f1", teamId: null, when: "Mon 09:02", createdAt: "2026-08-31T06:02:00Z" };

// AuthContext.tsx (read verbatim: lines 113, 228, 280, 284) parses these four
// endpoints UNWRAPPED (`data.user`, `data.workspaces`, `data.teams` at the
// response's top level) - not the app-wide `{success, data}` envelope the
// brief's fixture assumed. NotificationsPopover.tsx also reads its two
// fields unwrapped. usePaceNudges (use-pace-nudges.ts) is the one endpoint
// here that really does expect the `{success, data}` envelope - it throws
// when `json.success` is falsy. Adapted from the brief's literal handlers,
// which used the wrapped shape for all six and left AppLayout stuck on
// isAuthenticated=false (rendering null) for every test.
let memoryCountAsked = 0;
function handlers(opts: { nudges?: unknown[]; memoryPending?: number; features?: Record<string, boolean> } = {}) {
  // `features`: what the server says the workspace's plan includes. Unset, every page is in the plan.
  const ws = opts.features ? { ...workspace, features: opts.features } : workspace;
  return [
    http.get("/api/workspaces/w1/pace-memory/pending-count", () => {
      memoryCountAsked += 1;
      return HttpResponse.json({ success: true, data: { confirmed: 4, pending: opts.memoryPending ?? 0 } });
    }),
    http.get("/api/auth/me", () => HttpResponse.json({ success: true, data: { user, workspaces: [ws] } })),
    http.get("/api/workspaces", () => HttpResponse.json({ success: true, data: { workspaces: [ws] } })),
    http.get("/api/workspaces/w1/teams", () => HttpResponse.json({ success: true, data: { teams } })),
    http.get("/api/workspaces/w1/me/teams", () => HttpResponse.json({ success: true, data: { teams } })),
    http.get("/api/workspaces/w1/dashboard/pace-nudges", () => HttpResponse.json({ success: true, data: { nudges: opts.nudges ?? [nudge] } })),
    http.get("/api/notifications", () => HttpResponse.json({ success: true, data: { notifications: [], unreadCount: 0 } })),
  ];
}

function stubMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches, media: q, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  localStorage.setItem("currentWorkspaceId", "w1");
  // AuthContext.refreshTeams falls back to the workspace's default team
  // (isDefault: true, "Company" here) whenever no activeTeamId is saved -
  // the "__all__" sentinel is how a caller asks it to stay on "All teams".
  localStorage.setItem("activeTeamId", "__all__");
  server.use(...handlers());
  stubMatchMedia(false);
});
afterEach(() => {
  localStorage.clear();
  server.resetHandlers();
});

async function renderShell(
  path = "/dashboard/momentum",
  opts: { nudges?: unknown[]; memoryPending?: number; features?: Record<string, boolean> } = {},
) {
  if (opts.nudges || opts.memoryPending !== undefined || opts.features) server.use(...handlers(opts));
  // RTL's render() doesn't unmount a prior render - the nudge-card test
  // calls renderShell() three times in one `it`, so without this, all
  // three instances stay mounted and a `queryBy...` finds the first one.
  cleanup();
  const utils = renderWithProviders(<AppLayout><p>body</p></AppLayout>, { withAuth: true, initialPath: path });
  await screen.findByText("body");
  return utils;
}

describe("AppLayout shell (spec 5, G1, G3, G8, G10, G11)", () => {
  it.runIf(isCloud)("starts with the skip link and renders the three nav groups with seventeen links", async () => {
    await renderShell();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(document.body.querySelector("a")).toBe(skip);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByText("OVERVIEW")).toBeInTheDocument();
    expect(within(nav).getByText("STRATEGY")).toBeInTheDocument();
    expect(within(nav).getByText("WORKSPACE")).toBeInTheDocument();
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/dashboard/momentum", "/drift-radar", "/pace", "/pace/activity", "/pace/watches", "/pace/memory",
      "/plans", "/roadmap", "/initiatives", "/tasks", "/strategy-rooms", "/strategy-graph", "/documents", "/commit-mappings",
      "/dashboard/team", "/integrations", "/settings",
    ]);
    expect(within(nav).getByRole("link", { name: /Momentum/ })).toHaveAttribute("aria-current", "page");
    // D3 (rebrand phase 3) took Integrations out of the sidebar; Sohaib put it
    // back on 2026-09-16: users could only find it through Settings.
    expect(within(nav).getByRole("link", { name: /Integrations/ })).toHaveAttribute("href", "/integrations");
  });

  // protects=the sidebar lists what the workspace's plan includes, read from the server's answer and never the stored tier;
  // fails_when=a plan is shown a page whose every read it is refused, loses a page it has, or the layout still asks for the Memory count on a plan without Pace memory.
  it.runIf(isCloud).each<[string, Record<string, boolean>, string[]]>([
    [
      "Free",
      { driftRadarBasic: false, agentActions: false, watchRules: false, paceMemory: false, strategyRooms: false, strategyGraph: false, documents: false },
      ["/dashboard/momentum", "/pace", "/plans", "/roadmap", "/initiatives", "/tasks", "/commit-mappings", "/dashboard/team", "/integrations", "/settings"],
    ],
    [
      "Team",
      { strategyGraph: false, documents: false },
      [
        "/dashboard/momentum", "/drift-radar", "/pace", "/pace/activity", "/pace/watches", "/pace/memory",
        "/plans", "/roadmap", "/initiatives", "/tasks", "/strategy-rooms", "/commit-mappings",
        "/dashboard/team", "/integrations", "/settings",
      ],
    ],
  ])("lists only the pages a %s plan includes", async (_plan, features, hrefs) => {
    memoryCountAsked = 0;
    await renderShell("/dashboard/momentum", { features });
    const nav = screen.getByRole("navigation", { name: "Primary" });
    await waitFor(() => expect(within(nav).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(hrefs));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(memoryCountAsked > 0).toBe(features.paceMemory !== false);
  });

  it.runIf(isCloud)("marks only Activity as current on /pace/activity (longest-match, not both Pace and Activity)", async () => {
    await renderShell("/pace/activity");
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const current = within(nav).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(/Activity/);
  });

  it.runIf(isCloud)("Memory hides its waiting count at zero (F5 10A)", async () => {
    await renderShell();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const link = within(nav).getByRole("link", { name: "Memory" });
    expect(link).toHaveAttribute("href", "/pace/memory");
    expect(link).not.toHaveAttribute("aria-label");
    expect(within(link).queryByTestId("nav-waiting")).toBeNull();
  });

  it.runIf(isCloud)("Memory shows the waiting count with its aria-label when proposals wait (F5 10A)", async () => {
    await renderShell("/dashboard/momentum", { memoryPending: 3 });
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const link = await within(nav).findByRole("link", { name: "Memory, 3 waiting for your call" });
    expect(within(link).getByTestId("nav-waiting")).toHaveTextContent("3");
  });

  it("shows the workspace row under the wordmark, always", async () => {
    await renderShell();
    expect(screen.getByTestId("wsrow")).toHaveTextContent("Scenario");
  });

  it("renders the team switcher as one combobox at every width", async () => {
    // fireEvent.click doesn't open a Radix DropdownMenu in jsdom (it needs a
    // real pointer-event sequence); userEvent.click does - same pattern as
    // TeamSwitcher.test.tsx's own "offers an 'All teams' entry" case.
    const ue = userEvent.setup();
    await renderShell();
    // workspaceTeams populates from a second async fetch (refreshTeams) that
    // fires only after currentWorkspace resolves - findByRole (not getByRole)
    // waits that extra tick out, same as the real app's brief loading state.
    const trigger = await screen.findByRole("button", { name: /All teams/ });
    expect(trigger).toBeInTheDocument();
    await ue.click(trigger);
    expect(await screen.findByRole("menuitem", { name: /Engineering/ })).toBeInTheDocument();
    // Radix's DropdownMenu is modal by default: while open it marks the rest
    // of the page aria-hidden (including the trigger itself), so close it
    // before re-querying by role - Escape is Radix's own close binding.
    await ue.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    stubMatchMedia(true);
    expect(screen.getByRole("button", { name: /All teams/ })).toBeInTheDocument();
  });

  it("shows the nudge card with a deep link, and hides it without a nudge or on /pace", async () => {
    await renderShell();
    const card = await screen.findByTestId("pace-nudge");
    expect(within(card).getByRole("link", { name: "Review" })).toHaveAttribute("href", "/drift-radar#finding-f1");
    server.resetHandlers();
    await renderShell("/dashboard/momentum", { nudges: [] });
    await waitFor(() => expect(screen.queryByTestId("pace-nudge")).toBeNull());
    await renderShell("/pace");
    await waitFor(() => expect(screen.queryByTestId("pace-nudge")).toBeNull());
  });

  // protects=a Key Result nudge's text reaches Pace's composer without sitting in an address, which PostHog records on every page view;
  // fails_when=the text is in the link, or the link opens Pace with nothing to say
  it("a Key Result nudge opens Pace with its text in the history entry, not the address", async () => {
    server.use(...handlers({ nudges: [{ ...nudge, entityType: "kr", entityId: "k1", text: "ARR is behind by 12 points" }] }));
    cleanup();
    window.history.replaceState(null, "", "/dashboard/momentum");
    // The browser's own location, not the memory one: the history entry the link writes is what is read.
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <AuthProvider>
          <AppLayout>
            <p>body</p>
          </AppLayout>
        </AuthProvider>
      </QueryClientProvider>,
    );
    try {
      const review = within(await screen.findByTestId("pace-nudge")).getByRole("link", { name: "Review" });
      expect(review).toHaveAttribute("href", "/pace");
      await userEvent.click(review);
      expect(window.location.pathname).toBe("/pace");
      expect(window.location.search).toBe("");
      expect(window.history.state).toEqual({ prefill: "ARR is behind by 12 points" });
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("puts Send feedback in the user menu and keeps four topbar controls", async () => {
    const ue = userEvent.setup();
    await renderShell();
    const topbar = screen.getByRole("banner");
    // The user menu has two triggers now (sidebar row + this topbar avatar
    // mirror) - both named "Dana R.", so scope to the topbar one the same
    // way the rest of this test scopes its other topbar-control checks.
    await ue.click(within(topbar).getByRole("button", { name: /Dana R/ }));
    expect(await screen.findByRole("menuitem", { name: "Send feedback" })).toBeInTheDocument();
    expect(within(topbar).queryByRole("button", { name: /feedback/i })).toBeNull();
    expect(within(topbar).getByRole("button", { name: /command palette/i })).toBeInTheDocument();
    expect(within(topbar).getByRole("button", { name: /notifications/i })).toBeInTheDocument();
  });

  it("also opens the same user menu from the sidebar row (its own trigger, not the topbar one)", async () => {
    const ue = userEvent.setup();
    await renderShell();
    const sidebar = screen.getByTestId("app-sidebar");
    await ue.click(within(sidebar).getByRole("button", { name: /Dana R/ }));
    expect(await screen.findByRole("menuitem", { name: "Sign Out" })).toBeInTheDocument();
  });

  it("hides the FAB on /pace and while the drawer is open", async () => {
    await renderShell();
    expect(screen.getByTestId("pace-fab")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    await waitFor(() => expect(screen.queryByTestId("pace-fab")).toBeNull());
  });

  it("drawer: aria-expanded, Escape closes, focus returns, main is inert while open", async () => {
    await renderShell();
    const btn = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(btn);
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("main")).toHaveAttribute("inert");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false"));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
  });

  it("never writes the theme attribute", async () => {
    await renderShell();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  // Measured at 393px (Playwright, iPhone 14 Pro): a bare `flex-1` slot has
  // `min-width: auto`, so a long crumb (plan or initiative title) could not
  // shrink, widened the bar to 445px / 732px, pushed the avatar off-screen
  // and let iOS zoom the page out. `min-w-0` lets the slot shrink so the
  // consumer's own `truncate` can do its job.
  it("the topbar slot can shrink below its content (min-w-0) so crumbs never widen the bar", async () => {
    await renderShell();
    expect(screen.getByTestId("topbar-slot-target")).toHaveClass("min-w-0");
  });

  // /pace/activity used to read "Home > Pace": the first nav item whose href
  // prefixed the path won, so the page drew a second breadcrumb of its own.
  it.runIf(isCloud)("the fallback crumb names the deepest matching nav item, Activity for /pace/activity", async () => {
    await renderShell("/pace/activity");
    const crumb = within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText("Activity");
    expect(crumb).toHaveAttribute("aria-current", "page");
  });
});
