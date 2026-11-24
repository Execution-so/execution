import { isCloud } from "@/test/test-utils";
/**
 * Tests for MomentumPage (Task 28).
 *
 * MomentumPage pulls in the full AppLayout (sidebar / topbar / Pace FAB) when
 * rendered, plus the real PaceHero / SetupStateHero which both spin up SSE +
 * React Query work. We mock at the module boundary so these tests focus on
 * the page's job: get a workspaceId + setupState, branch correctly, and pass
 * data through to the right composites.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithProviders, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { momentumCopy } from "@/lib/copy/momentum";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

/* ─── Mocks ─────────────────────────────────────────────────────────── */

// AppLayout is the giant shell. Replace it with a pass-through container so
// the tests focus on the page body and do not need an authenticated session,
// MSW handlers for /api/auth/me, etc. The TopbarSlotProvider stub satisfies
// the TopbarSlot the page mounts in its body.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => (
    <div data-testid="stub-app-layout">{children}</div>
  ),
  usePace: () => ({ openChat: vi.fn() }),
}));
// The welcome card's Ask Pace button reads the chat opener from its own module.
vi.mock("@/layouts/pace-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/layouts/pace-context")>()),
  usePace: () => ({ openChat: vi.fn() }),
}));

// TopbarSlot renders via createPortal in production. Stub it to render
// children inline so we can assert the breadcrumb is present in the DOM.
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// useAuth — mutable fixture so each test can override.
const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

// useSetupState — mutable fixture.
const mockUseSetupState = vi.fn();
vi.mock("@/hooks/use-setup-state", () => ({
  useSetupState: (workspaceId: string | null | undefined) => mockUseSetupState(workspaceId),
}));

// QuarterHealth — mutable fixture (same pattern as mockUseSetupState).
const mockUseQuarterHealth = vi.fn();
vi.mock("@/hooks/use-quarter-health", () => ({
  useQuarterHealth: (workspaceId: string | null | undefined) => mockUseQuarterHealth(workspaceId),
}));

// useDashboardPrefs is consumed by AttentionStrip.
vi.mock("@/hooks/use-dashboard-prefs", () => ({
  useDashboardPrefs: () => ({ dashboardDefault: null, dashboardAttentionSlots: null }),
  useUpdateDashboardPrefs: () => ({ mutate: vi.fn() }),
}));

// useDensity for cards that consume it.
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowPadY: 10, cardPad: 14, cardStackGap: 14 }),
}));

// useAttentionSlot — MomentumPage calls this 4x directly (allEmpty check,
// 6a). Mutable fixture; default (non-"none" severity) mirrors "there's
// something to see" so existing tests keep their prior implicit behaviour.
const mockUseAttentionSlot = vi.fn();
vi.mock("@/hooks/use-attention-slot", () => ({
  useAttentionSlot: (slotKey: string, workspaceId: string | null) =>
    mockUseAttentionSlot(slotKey, workspaceId),
}));

// SSE narrative hook — PaceHero will call this. Return idle.
vi.mock("@/hooks/use-dashboard-narrative", () => ({
  useDashboardNarrative: () => ({ status: "idle", narrative: null }),
}));

// A test sets edition.free to get the free edition's headline slot (the
// publish job ships edition.public.tsx as edition.tsx).
const edition = vi.hoisted(() => ({ free: false }));
vi.mock("@/edition", async (importOriginal) => {
  const paid = await importOriginal<typeof import("@/edition")>();
  const free = await import("@/edition.public");
  return {
    ...paid,
    get PaceHeadline() {
      return edition.free ? free.PaceHeadline : paid.PaceHeadline;
    },
  };
});

// AttentionStrip pulls from attention-slot-registry; the parseSlotPref helper
// works fine on null, but we stub the whole component to avoid bringing in
// the slot registry's data dependencies.
vi.mock("@/components/dashboard/AttentionStrip", () => ({
  AttentionStrip: () => <div data-testid="attention-strip" />,
}));

import MomentumPage from "./MomentumPage";

/* ─── Fixtures ──────────────────────────────────────────────────────── */

function authFixture(overrides: Partial<{ workspaceId: string | null; user: { fullName?: string; email?: string } | null; tier: string; features: Record<string, boolean>; role: string }> = {}) {
  const workspaceId = overrides.workspaceId ?? "ws-test";
  return {
    user: overrides.user === undefined
      ? { id: "u-1", fullName: "Sohaib Thiab", email: "sohaib@example.com" }
      : overrides.user,
    currentWorkspace: workspaceId
      ? {
          id: workspaceId,
          name: "Acme",
          slug: "acme",
          avatarUrl: null,
          plan: "pro_plus",
          role: overrides.role ?? "owner",
          subscriptionTier: overrides.tier ?? "pro_plus",
          features: overrides.features,
        }
      : null,
    workspaces: [],
    activeTeamId: null,
    workspaceTeams: [],
    myTeams: [],
    accessToken: "tok",
    isLoading: false,
    isAuthenticated: true,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    setCurrentWorkspace: vi.fn(),
    setActiveTeamId: vi.fn(),
    refreshWorkspaces: vi.fn(),
    refreshTeams: vi.fn(),
    refreshUser: vi.fn(),
  };
}

/**
 * Render the page with a plain setup-state fixture. `setup: "empty"` drives
 * the pre-setup branch; the default drives the fully-populated branch.
 * Individual tests still override `mockUseAuth` / `mockUseSetupState` /
 * `mockUseQuarterHealth` afterwards when they need a different shape.
 */
function renderMomentum(opts: { setup?: "populated" | "empty" } = {}) {
  const isComplete = opts.setup !== "empty";
  mockUseAuth.mockReturnValue(authFixture());
  mockUseSetupState.mockReturnValue({
    data: {
      reviewedDrafts: isComplete,
      createdTeam: isComplete,
      invitedTeammates: isComplete,
      connectedTools: isComplete,
      isComplete,
    },
    isLoading: false,
  });
  return renderWithProviders(<MomentumPage />);
}

beforeEach(() => {
  edition.free = false;
  mockUseAuth.mockReset();
  mockUseSetupState.mockReset();
  mockUseQuarterHealth.mockReset();
  mockUseQuarterHealth.mockReturnValue({ data: [], isLoading: false });
  mockUseAttentionSlot.mockReset();
  mockUseAttentionSlot.mockReturnValue({
    definition: { key: "x", label: "x" },
    data: { count: 1, topItem: null },
    severity: "warn",
    isLoading: false,
    isError: false,
  });
  (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
  // "Skip for now" is remembered in the browser: start each test without it.
  window.localStorage.clear();
  // The empty branch asks whether GitHub is connected. Not, unless a test says so.
  server.use(
    http.get("*/api/workspaces/:id/github/installation", () => HttpResponse.json({ success: true, data: null })),
    // Nobody here joined recently, unless a test says so.
    http.get("*/api/workspaces/:id/me/welcome", () => HttpResponse.json({ success: true, data: { show: false } })),
  );
});

/* ─── Tests ─────────────────────────────────────────────────────────── */

describe("MomentumPage", () => {
  it("renders the loading shell while setup state is loading", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({ data: undefined, isLoading: true });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByTestId("momentum-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("momentum-empty")).not.toBeInTheDocument();
    expect(screen.queryByTestId("momentum-populated")).not.toBeInTheDocument();
  });

  it("renders the loading shell when there is no workspace", () => {
    mockUseAuth.mockReturnValue(authFixture({ workspaceId: null }));
    mockUseSetupState.mockReturnValue({ data: undefined, isLoading: false });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByTestId("momentum-loading")).toBeInTheDocument();
  });

  it("with Drift Radar and the Slack bot off, the empty branch drops the drift cards and the apps that cannot connect", () => {
    mockUseAuth.mockReturnValue(authFixture({ tier: "free", features: { driftRadarBasic: false, slackBot: false } }));
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: false, createdTeam: false, invitedTeammates: false, connectedTools: false, isComplete: false },
      isLoading: false,
    });
    renderWithProviders(<MomentumPage />);
    const grid = screen.getByTestId("momentum-empty-integrations");
    expect(grid.textContent).toContain("GitHub");
    expect(grid.textContent).toContain("Linear");
    expect(grid.textContent).toContain("Jira");
    expect(grid.textContent).not.toContain("Slack");
    expect(grid.textContent).not.toMatch(/Execution Drift|Momentum Drift/);
    expect(screen.queryByTestId("insights-skeleton-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("drift-signals-explainer")).not.toBeInTheDocument();
  });

  it("renders the empty branch when setup is incomplete", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: false,
        createdTeam: false,
        invitedTeammates: false,
        connectedTools: false,
        isComplete: false,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByTestId("momentum-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("momentum-populated")).not.toBeInTheDocument();
    // SetupStateHero is part of the empty branch — its presence is the
    // most stable signal that the empty body rendered.
    expect(screen.getByTestId("setup-state-hero")).toBeInTheDocument();
    expect(screen.getByTestId("momentum-empty-integrations")).toBeInTheDocument();
    expect(screen.getByTestId("insights-skeleton-card")).toBeInTheDocument();
    expect(screen.getByTestId("drift-signals-explainer")).toBeInTheDocument();
    // Fix-wave finding 6 + R23: the page must not render its own <h1>;
    // SetupStateHero's welcome sentence IS the page h1, and the tour
    // anchor lives on it.
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveAttribute("data-tour-anchor", "momentum-header");
    expect(document.querySelectorAll('[data-tour-anchor="momentum-header"]')).toHaveLength(1);
  });

  describe("Skip for now on the setup checklist", () => {
    const twoOfFour = {
      reviewedDrafts: true,
      createdTeam: false,
      invitedTeammates: false,
      connectedTools: true,
      isComplete: false,
    };

    // fails_when=the checklist cannot be left, or leaving it loses the way back
    it("opens the dashboard, says how far setup got, and Back to setup returns to the checklist", async () => {
      mockUseAuth.mockReturnValue(authFixture());
      mockUseSetupState.mockReturnValue({ data: twoOfFour, isLoading: false });
      renderWithProviders(<MomentumPage />);

      await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
      expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
      expect(screen.queryByTestId("momentum-empty")).not.toBeInTheDocument();
      const line = screen.getByTestId("momentum-setup-skipped");
      expect(line).toHaveTextContent(momentumCopy.setup.skipped(2, 4));
      expect(posthog.capture).toHaveBeenCalledWith("dashboard_setup_skipped", { workspaceId: "ws-test" });
      expect(posthog.capture).toHaveBeenCalledWith("dashboard_view", expect.objectContaining({ state: "populated" }));

      await userEvent.click(within(line).getByRole("button", { name: momentumCopy.setup.resume }));
      expect(screen.getByTestId("momentum-empty")).toBeInTheDocument();
      expect(screen.queryByTestId("momentum-setup-skipped")).not.toBeInTheDocument();
    });

    // fails_when=a skip is forgotten on reload, or leaks into another workspace
    it("remembers the skip on the next visit, for that workspace only", () => {
      window.localStorage.setItem("momentumSetupSkipped:ws-test", "1");
      mockUseSetupState.mockReturnValue({ data: twoOfFour, isLoading: false });

      mockUseAuth.mockReturnValue(authFixture());
      const first = renderWithProviders(<MomentumPage />);
      expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
      first.unmount();

      mockUseAuth.mockReturnValue(authFixture({ workspaceId: "ws-other" }));
      renderWithProviders(<MomentumPage />);
      expect(screen.getByTestId("momentum-empty")).toBeInTheDocument();
    });

    // fails_when=a finished setup still talks about setup
    it("says nothing about setup once every step is done", () => {
      window.localStorage.setItem("momentumSetupSkipped:ws-test", "1");
      renderMomentum();
      expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
      expect(screen.queryByTestId("momentum-setup-skipped")).not.toBeInTheDocument();
    });
  });

  // The checklist is a creator's to-do list: three of its steps need an admin.
  describe("who gets the setup checklist", () => {
    const unfinished = {
      reviewedDrafts: true,
      createdTeam: false,
      invitedTeammates: false,
      connectedTools: false,
      teamStep: true,
      isComplete: false,
    };

    it.each([
      ["an editor", "editor"],
      ["a viewer", "viewer"],
    ])("%s gets the dashboard while setup is unfinished, with no checklist and no setup line", (_who, role) => {
      mockUseAuth.mockReturnValue(authFixture({ role }));
      mockUseSetupState.mockReturnValue({ data: unfinished, isLoading: false });
      renderWithProviders(<MomentumPage />);
      expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
      expect(screen.queryByTestId("setup-state-hero")).not.toBeInTheDocument();
      expect(screen.queryByTestId("momentum-setup-skipped")).not.toBeInTheDocument();
      expect(posthog.capture).toHaveBeenCalledWith("dashboard_view", expect.objectContaining({ state: "populated" }));
    });

    it("an admin still gets the checklist", () => {
      mockUseAuth.mockReturnValue(authFixture({ role: "admin" }));
      mockUseSetupState.mockReturnValue({ data: unfinished, isLoading: false });
      renderWithProviders(<MomentumPage />);
      expect(screen.getByTestId("setup-state-hero")).toBeInTheDocument();
    });

    it.each([
      ["an editor", "editor", "momentum-populated"],
      ["an admin", "admin", "momentum-empty"],
    ])("puts the welcome card above the page for %s who just joined", async (_who, role, branch) => {
      server.use(
        http.get("*/api/workspaces/:id/me/welcome", () =>
          HttpResponse.json({
            success: true,
            data: { show: true, role, workspaceName: "Acme", invitedBy: null, teams: [], keyResultCount: 0, keyResults: [] },
          }),
        ),
      );
      mockUseAuth.mockReturnValue(authFixture({ role }));
      mockUseSetupState.mockReturnValue({ data: unfinished, isLoading: false });
      renderWithProviders(<MomentumPage />);
      const welcome = await screen.findByTestId("joiner-welcome");
      expect(welcome).toHaveTextContent(momentumCopy.joined.heading("Acme", "Sohaib"));
      // First in <main>, ahead of either branch.
      expect(screen.getByRole("main").firstElementChild).toBe(welcome);
      expect(screen.getByTestId(branch)).toBeInTheDocument();
    });

    // Cloud Free and self-host: one team allowed, and the default team is it.
    it("counts no team step in the setup line on a tier with one team", async () => {
      mockUseAuth.mockReturnValue(authFixture({ tier: "free" }));
      mockUseSetupState.mockReturnValue({ data: { ...unfinished, teamStep: false }, isLoading: false });
      renderWithProviders(<MomentumPage />);
      expect(screen.queryByTestId("setup-step-createdTeam")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
      expect(screen.getByTestId("momentum-setup-skipped")).toHaveTextContent(momentumCopy.setup.skipped(1, 3));
    });
  });

  // fails_when=a workspace that connected GitHub still sees Connect on its GitHub tile
  it("shows the GitHub tile as connected once the workspace has a GitHub App installation", async () => {
    server.use(
      http.get("*/api/workspaces/ws-test/github/installation", () =>
        HttpResponse.json({
          success: true,
          data: {
            id: "gi-1",
            workspaceId: "ws-test",
            installationId: "1",
            accountLogin: "acme-labs",
            accountType: "Organization",
            createdAt: "2026-11-01T00:00:00.000Z",
          },
        }),
      ),
    );
    renderMomentum({ setup: "empty" });
    await waitFor(() =>
      expect(screen.getByTestId("integration-card-github")).toHaveAttribute("data-status", "connected"),
    );
    expect(screen.getByTestId("integration-card-linear")).toHaveAttribute("data-status", "not_connected");
  });

  it("hides the draft strategy card once a plan exists and none is still a draft", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: false, invitedTeammates: false, connectedTools: false, isComplete: false },
      isLoading: false,
    });
    server.use(
      http.get("/api/workspaces/:workspaceId/plans", () =>
        HttpResponse.json({ success: true, data: { plans: [{ id: "p1", name: "12-Month Strategy", status: "active", workspaceId: "ws-1" }] } }),
      ),
    );
    renderWithProviders(<MomentumPage />);
    expect(screen.getByTestId("momentum-empty")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("draft-strategy-card")).not.toBeInTheDocument());
  });

  it("keeps the draft strategy card while the workspace has no plan at all", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: false, createdTeam: false, invitedTeammates: false, connectedTools: false, isComplete: false },
      isLoading: false,
    });
    server.use(http.get("/api/workspaces/:workspaceId/plans", () => HttpResponse.json({ success: true, data: { plans: [] } })));
    renderWithProviders(<MomentumPage />);
    await waitFor(() => expect(screen.getByTestId("draft-strategy-empty")).toBeInTheDocument());
  });

  it.runIf(isCloud)("renders the populated branch when setup is complete", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
    expect(screen.queryByTestId("momentum-empty")).not.toBeInTheDocument();
    // T11: PaceHero renders in `asHeadline` mode - the page's own <h1> IS
    // PaceHero's narrative sentence (spec 6.2, G12), not a separate greeting
    // card - so "pace-hero" (the headline itself) is the stable signal here.
    expect(screen.getByTestId("pace-hero")).toBeInTheDocument();
    // AttentionStrip is mocked but should still render its stub.
    expect(screen.getByTestId("attention-strip")).toBeInTheDocument();
  });

  // fails_when=the free edition renders Pace's narrative headline or no h1
  it("free edition: the h1 is the page title, not Pace's read", () => {
    edition.free = true;
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: true, invitedTeammates: true, connectedTools: true, isComplete: true },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Momentum" })).toHaveAttribute(
      "data-tour-anchor",
      "momentum-header",
    );
    expect(screen.queryByTestId("pace-hero")).not.toBeInTheDocument();
  });

  // protects=Pace's weekly read starts at Team: below it the page keeps a plain title and opens no narrative stream;
  // fails_when=a plan without paceNarratives renders Pace's headline (its stream is refused), or no h1 at all.
  it.runIf(isCloud)("a plan without Pace's narratives: the h1 is the page title, not Pace's read", () => {
    mockUseAuth.mockReturnValue(authFixture({ tier: "free", features: { paceNarratives: false } }));
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: true, invitedTeammates: true, connectedTools: true, isComplete: true },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Momentum" })).toHaveAttribute(
      "data-tour-anchor",
      "momentum-header",
    );
    expect(screen.queryByTestId("pace-hero")).not.toBeInTheDocument();
  });

  it("renders the topbar breadcrumb with Momentum", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    const topbar = screen.getByTestId("topbar-slot");
    expect(topbar).toHaveTextContent("Momentum");
  });

  // T11: the personalized "Good day, {name}" greeting card is gone - the
  // headline is now the data-backed narrative sentence (spec 6.2), which
  // doesn't surface ownerFirstName. This test now guards the underlying
  // email-local-part fallback (`MomentumPage`'s own useMemo) against
  // throwing rather than asserting a DOM string that no longer exists.
  it("falls back to email local-part when fullName is missing without crashing", () => {
    mockUseAuth.mockReturnValue(
      authFixture({ user: { fullName: "", email: "tester@example.com" } }),
    );
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(screen.getByTestId("momentum-populated")).toBeInTheDocument();
  });

  it("emits dashboard_view with state=empty when setup is incomplete", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: false,
        createdTeam: false,
        invitedTeammates: false,
        connectedTools: false,
        isComplete: false,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(posthog.capture).toHaveBeenCalledWith("dashboard_view", {
      surface: "momentum",
      state: "empty",
      workspaceId: "ws-test",
    });
  });

  it("emits dashboard_view with state=populated when setup is complete", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    renderWithProviders(<MomentumPage />);

    expect(posthog.capture).toHaveBeenCalledWith("dashboard_view", {
      surface: "momentum",
      state: "populated",
      workspaceId: "ws-test",
    });
  });

  it("emits dashboard_setup_step_completed when a step flips false→true", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    // Start with all steps false.
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: false,
        createdTeam: false,
        invitedTeammates: false,
        connectedTools: false,
        isComplete: false,
      },
      isLoading: false,
    });

    const { rerender } = renderWithProviders(<MomentumPage />);
    (posthog.capture as ReturnType<typeof vi.fn>).mockClear();

    // Flip reviewedDrafts → true.
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: false,
        invitedTeammates: false,
        connectedTools: false,
        isComplete: false,
      },
      isLoading: false,
    });
    rerender(<MomentumPage />);

    expect(posthog.capture).toHaveBeenCalledWith(
      "dashboard_setup_step_completed",
      {
        step: "reviewedDrafts",
        workspaceId: "ws-test",
      },
    );
  });

  it("emits dashboard_setup_complete when all 4 steps reach true", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    // Start with 3/4 steps complete.
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: false,
        isComplete: false,
      },
      isLoading: false,
    });

    const { rerender } = renderWithProviders(<MomentumPage />);
    (posthog.capture as ReturnType<typeof vi.fn>).mockClear();

    // Flip the last step.
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });
    rerender(<MomentumPage />);

    expect(posthog.capture).toHaveBeenCalledWith("dashboard_setup_complete", {
      workspaceId: "ws-test",
      daysSinceCreation: null,
    });
  });

  // C8 (codex): customer_signal findings with different score semantics must NOT
  // be included in the composite driftTotalScore displayed on the Momentum page.
  it("C8: driftTotalScore is composite-only — CS finding does not shift the score", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    // One composite finding at score 50, one customer_signal at score 100.
    // The rendered score must be 50 (composite-only), not 75 ((50+100)/2).
    server.use(
      http.get("/api/workspaces/:workspaceId/drift-radar/findings", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              {
                id: "f-comp", workspaceId: "ws-test", initiativeId: "i1",
                signalType: "composite", driftScore: "50", severity: "medium",
                signalBreakdown: { goal: 50, execution: 50, momentum: 50, ownerEngagement: 50, focus: null },
                signalAgreementCount: 1, claim: "composite claim", evidence: [],
                suggestedAction: null, status: "new", snoozedUntil: null,
                periodStart: "2026-05-01", periodEnd: "2026-05-08",
                computedAt: "2026-05-08T00:00:00Z",
                createdAt: "2026-05-08T00:00:00Z", updatedAt: "2026-05-08T00:00:00Z",
              },
              {
                id: "f-cs", workspaceId: "ws-test", initiativeId: null,
                signalType: "customer_signal", driftScore: "100", severity: "high",
                signalBreakdown: { kind: "customer_signal", churnRisk: 0.8, claimType: "churn_risk", sourceApp: "Zendesk", ticketCount: 5 },
                signalAgreementCount: 1, claim: "cs claim", evidence: [],
                suggestedAction: null, status: "new", snoozedUntil: null,
                periodStart: "2026-05-01", periodEnd: "2026-05-08",
                computedAt: "2026-05-08T00:00:00Z",
                createdAt: "2026-05-08T00:00:00Z", updatedAt: "2026-05-08T00:00:00Z",
              },
            ],
            count: 2,
          },
        }),
      ),
    );

    renderWithProviders(<MomentumPage />);

    // The "What Pace noticed" rail renders "Weighted score · {totalScore}/100"
    // (T11: used to live inside the now-unboxed DriftSignalsCard).
    // With composite-only filtering: 50/100. Without: 75/100.
    await waitFor(() => {
      expect(screen.getByTestId("drift-signals-total")).toHaveTextContent("50/100");
    });
  });

  it("renders 3 UpcomingCard rows when the upcoming endpoint returns 3 items", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        isComplete: true,
      },
      isLoading: false,
    });

    server.use(
      http.get("/api/workspaces/:workspaceId/dashboard/upcoming", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              { id: "i1", title: "Ship feature X", type: "milestone", when: "Tomorrow", href: "/initiatives/i1" },
              { id: "kr1", title: "Check in on KR", type: "check-in", when: "Friday", href: "/plans/p1?kr=kr1" },
              { id: "p1", title: "Q2 plan closes", type: "review", when: "May 19", href: "/plans/p1" },
            ],
            count: 3,
          },
        }),
      ),
    );

    renderWithProviders(<MomentumPage />);

    await waitFor(() => {
      const rows = screen.getAllByTestId("upcoming-row");
      expect(rows).toHaveLength(3);
    });
    expect(screen.getByTestId("upcoming-count")).toHaveTextContent("3 ITEMS");
  });

  // fails_when=the commit log prints the server's timestamp as it arrives
  // ("2026-11-10T19:41:17.686Z", seen on a fresh install)
  it("says when a strategy commit happened in words, not as a raw timestamp", async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    server.use(
      http.get("/api/workspaces/:workspaceId/dashboard/strategy-commits", () =>
        HttpResponse.json({
          success: true,
          data: {
            commits: [
              {
                id: "c1",
                sha: "f3203d",
                when: twoHoursAgo,
                author: { id: "u-1", name: "Mira K.", isPace: false },
                title: "Created a plan from Key Results",
                diff: "+1 plan",
              },
            ],
          },
        }),
      ),
    );
    renderMomentum();

    const row = await screen.findByTestId("strategy-commit-row");
    expect(row).toHaveTextContent("2h ago");
    expect(row).not.toHaveTextContent(twoHoursAgo);
  });

  // T11 (spec 6.2, G2, G12) — data-backed headline, four-stat row, ruled
  // sections in the three-first order, and no populated card keeps its own
  // boxed frame once it lives inside a ruled section.
  it("renders the data-backed headline, the four stats and the three-first order (G2, G12)", async () => {
    mockUseQuarterHealth.mockReturnValue({
      data: [{ planId: "p1", planName: "Q3", daysRemaining: 47, currentProgressPct: 61, forecastGainPct: 20, forecastFinalPct: 84, band: "amber" }],
      isLoading: false,
    });
    // Two composite findings + one customer_signal: "Open drift signals" must
    // read 2 (compositeFindings.length, E5) - not 3 (all findings) and not a
    // fixed 5 (driftSignals.length, the five weighted category axes).
    server.use(
      http.get("/api/workspaces/:workspaceId/drift-radar/findings", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              {
                id: "f1", workspaceId: "ws-test", initiativeId: "i1",
                signalType: "composite", driftScore: "50", severity: "medium",
                signalBreakdown: { goal: 50, execution: 50, momentum: 50, ownerEngagement: 50, focus: null },
                signalAgreementCount: 1, claim: "c1", evidence: [],
                suggestedAction: null, status: "new", snoozedUntil: null,
                periodStart: "2026-05-01", periodEnd: "2026-05-08",
                computedAt: "2026-05-08T00:00:00Z",
                createdAt: "2026-05-08T00:00:00Z", updatedAt: "2026-05-08T00:00:00Z",
              },
              {
                id: "f2", workspaceId: "ws-test", initiativeId: "i2",
                signalType: "composite", driftScore: "60", severity: "medium",
                signalBreakdown: { goal: 50, execution: 50, momentum: 50, ownerEngagement: 50, focus: null },
                signalAgreementCount: 1, claim: "c2", evidence: [],
                suggestedAction: null, status: "new", snoozedUntil: null,
                periodStart: "2026-05-01", periodEnd: "2026-05-08",
                computedAt: "2026-05-08T00:00:00Z",
                createdAt: "2026-05-08T00:00:00Z", updatedAt: "2026-05-08T00:00:00Z",
              },
              {
                id: "f-cs", workspaceId: "ws-test", initiativeId: null,
                signalType: "customer_signal", driftScore: "100", severity: "high",
                signalBreakdown: { kind: "customer_signal", churnRisk: 0.8, claimType: "churn_risk", sourceApp: "Zendesk", ticketCount: 5 },
                signalAgreementCount: 1, claim: "cs", evidence: [],
                suggestedAction: null, status: "new", snoozedUntil: null,
                periodStart: "2026-05-01", periodEnd: "2026-05-08",
                computedAt: "2026-05-08T00:00:00Z",
                createdAt: "2026-05-08T00:00:00Z", updatedAt: "2026-05-08T00:00:00Z",
              },
            ],
            count: 3,
          },
        }),
      ),
    );
    renderMomentum();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/./);
    const stats = screen.getByTestId("quarter-stat-row");
    expect(within(stats).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      "Active plans",
      "Quarter progress",
      "Forecast landing",
      "Open drift signals",
    ]);
    await waitFor(() => {
      expect(within(stats).getByRole("group", { name: "Open drift signals" })).toHaveTextContent("2");
    });
    expect(stats).toHaveClass("md:grid-cols-4");
    expect(within(stats).getByRole("group", { name: "Forecast landing" })).not.toHaveClass("col-span-2");
    const main = screen.getByTestId("momentum-main");
    const order = within(main).getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(order.slice(0, 3)).toEqual(["Needs attention", "Drift trend", "Velocity blockers"]);
    expect(order[3]).toBe("THIS WEEK");
    expect(main.querySelectorAll(".card").length).toBe(0);
  });

  // Cloud Free and self-host. Seen on a fresh self-hosted install with GitHub
  // connected: "Drift radar inactive. Connect Jira, Linear, ClickUp or GitHub".
  // fails_when=an edition with no Drift Radar shows the drift stat, the drift
  // trend, drift blockers or a drift score, none of which can ever fill there
  it("with Drift Radar off, the dashboard has three stats and no drift cards, and asks for no drift trend", async () => {
    let trendAsked = 0;
    server.use(
      http.get("/api/workspaces/:workspaceId/dashboard/drift-trend", () => {
        trendAsked++;
        return HttpResponse.json({ success: true, data: { series: [], score: null, severity: null, delta: 0, sampleCount: 0 } });
      }),
    );
    mockUseQuarterHealth.mockReturnValue({
      data: [{ planId: "p1", planName: "Q3", daysRemaining: 47, currentProgressPct: 61, forecastGainPct: 20, forecastFinalPct: 84, band: "amber" }],
      isLoading: false,
    });
    mockUseAuth.mockReturnValue(authFixture({ features: { driftRadarBasic: false } }));
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: true, invitedTeammates: true, connectedTools: true, isComplete: true },
      isLoading: false,
    });
    renderWithProviders(<MomentumPage />);

    const stats = await screen.findByTestId("quarter-stat-row");
    expect(within(stats).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      "Active plans",
      "Quarter progress",
      "Forecast landing",
    ]);
    expect(stats).toHaveClass("md:grid-cols-3");
    // Two columns on a phone: the third stat fills the second row.
    expect(within(stats).getByRole("group", { name: "Forecast landing" })).toHaveClass("col-span-2", "md:col-span-1");
    const main = screen.getByTestId("momentum-main");
    const order = within(main).getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(order.slice(0, 2)).toEqual(["Needs attention", "THIS WEEK"]);
    expect(screen.queryByTestId("drift-signals-total")).toBeNull();
    expect(screen.getByTestId("momentum-populated").textContent).not.toMatch(/drift/i);
    // Time for a wrongly enabled request to leave.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(trendAsked).toBe(0);
  });

  // fails_when=the rail counts intensity buckets instead of events, or reads
  // "1 Strategy this window"
  it("the activity rail counts events in words, one and many", async () => {
    server.use(
      http.get("/api/workspaces/:workspaceId/dashboard/activity-heatmap", () =>
        HttpResponse.json({
          success: true,
          data: {
            rows: [
              // 9 check-ins over two days bin to 4 + 2 = 6; the rail says 9.
              { name: "OKR check-ins", cells: [4, 2], total: 9 },
              { name: "Strategy", cells: [1, 0], total: 1 },
              { name: "PR merges", cells: [0, 0], total: 0 },
            ],
            windowStart: "2026-11-01T00:00:00Z",
            windowEnd: "2026-11-14T23:59:59Z",
          },
        }),
      ),
    );
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: true, invitedTeammates: true, connectedTools: true, isComplete: true },
      isLoading: false,
    });
    renderWithProviders(<MomentumPage />);

    expect(await screen.findByText("check-ins in 14 days")).toBeInTheDocument();
    expect(screen.getByText("check-ins in 14 days").previousElementSibling).toHaveTextContent("9");
    expect(screen.getByText("strategy change in 14 days")).toBeInTheDocument();
    expect(screen.queryByText(/pull requests merged/)).toBeNull();
    expect(screen.queryByText(/this window/)).toBeNull();
  });

  it("floors both layout columns at 0 so nowrap card text cannot widen the page (phone zoom-out bug)", async () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({
      data: { reviewedDrafts: true, createdTeam: true, invitedTeammates: true, connectedTools: true, isComplete: true },
      isLoading: false,
    });
    renderWithProviders(<MomentumPage />);
    const main = await screen.findByTestId("momentum-main");
    // `2fr` alone = minmax(auto, 2fr): the column grows to the widest nowrap
    // title and iOS Safari shrinks the whole page. minmax(0, …) pins it.
    expect(main.parentElement?.className).toMatch(/grid-cols-1\b/);
    expect(main.parentElement?.className).toMatch(/md:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)\]/);
  });

  it("shows 'Nothing needs you this week' next to AttentionStrip when every attention slot is clear (6a)", async () => {
    mockUseAttentionSlot.mockReturnValue({
      definition: { key: "x", label: "x" },
      data: { count: 0, topItem: null },
      severity: "none",
      isLoading: false,
      isError: false,
    });
    renderMomentum();
    await screen.findByTestId("attention-strip");
    expect(screen.getByTestId("attention-empty")).toHaveTextContent("Nothing needs you this week.");
  });

  it("hides the attention-empty line when at least one slot has signal", async () => {
    // beforeEach default already returns severity "warn" for every slot.
    renderMomentum();
    await screen.findByTestId("attention-strip");
    expect(screen.queryByTestId("attention-empty")).toBeNull();
  });

  it("hides the stat row before the first plan (6a)", async () => {
    mockUseQuarterHealth.mockReturnValue({ data: [], isLoading: false });
    renderMomentum({ setup: "empty" });
    await screen.findByText(/Draft your first strategy/);
    expect(screen.queryByTestId("quarter-stat-row")).toBeNull();
  });

  it("loading shell wears the kit: no inline style", () => {
    mockUseAuth.mockReturnValue(authFixture());
    mockUseSetupState.mockReturnValue({ data: undefined, isLoading: true });
    const { container } = renderWithProviders(<MomentumPage />);
    expect(screen.getByTestId("momentum-loading")).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("drift trend inactive block wears the kit: .card, no inline style, kit CTA", async () => {
    server.use(
      http.get("/api/workspaces/:workspaceId/dashboard/drift-trend", () =>
        HttpResponse.json({ success: true, data: { series: [], score: null, severity: null, delta: 0, sampleCount: 0 } }),
      ),
    );
    renderMomentum();
    const block = await screen.findByTestId("drift-trend-inactive");
    expect(block.className).toMatch(/\bcard\b/);
    expect(block.hasAttribute("style")).toBe(false);
    expect(block.querySelectorAll("[style]")).toHaveLength(0);
    const cta = screen.getByRole("link", { name: /Connect integrations/ });
    expect(cta.className).toMatch(/\bbtn-line\b/);
    expect(cta).toHaveAttribute("href", "/integrations");
  });

  it.runIf(isCloud)("shows a decision's decidedAt as a relative time, never the raw ISO string", async () => {
    const iso = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    server.use(
      http.get("/api/workspaces/:workspaceId/decisions", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              {
                id: "dec1",
                title: "Chose Linear over Jira for the platform team",
                rationale: null,
                status: "decided",
                decidedAt: iso,
                createdAt: iso,
                decidedByUserId: "u1",
                decidedByName: "Mira",
              },
            ],
            count: 1,
          },
        }),
      ),
    );
    renderMomentum();
    const row = await screen.findByTestId("recent-decision-row");
    expect(row).toHaveTextContent("3 days ago");
    expect(row.textContent).not.toContain(iso);
  });

  it.runIf(isCloud)("marks a decision Pace captured with the Pace author tag", async () => {
    // capture_decision writes context.capturedFrom ("pace_chat" or
    // "strategy_room"); a decision logged by hand has no such marker.
    const iso = new Date(Date.now() - 3600 * 1000).toISOString();
    const row = (id: string, title: string, context: Record<string, unknown> | null) => ({
      id, title, rationale: null, status: "accepted", decidedAt: iso, createdAt: iso,
      decidedByUserId: "u1", decidedByName: "Mira", context,
    });
    server.use(
      http.get("/api/workspaces/:workspaceId/decisions", () =>
        HttpResponse.json({
          success: true,
          data: {
            items: [
              row("dec-pace", "Pause SOC 2 until July", { capturedFrom: "pace_chat", conversationId: "c1" }),
              row("dec-hand", "Chose Linear over Jira", null),
              row("dec-drift", "Reassign the SOC 2 initiative", { capturedFrom: "drift_finding", findingId: "f1" }),
            ],
            count: 3,
          },
        }),
      ),
    );
    renderMomentum();
    const rows = await screen.findAllByTestId("recent-decision-row");
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector('[data-testid="pace-author-tag"]')).not.toBeNull();
    expect(rows[1].querySelector('[data-testid="pace-author-tag"]')).toBeNull();
    expect(rows[1]).toHaveTextContent("Mira");
    expect(rows[2].querySelector('[data-testid="pace-author-tag"]')).not.toBeNull();
  });
});
