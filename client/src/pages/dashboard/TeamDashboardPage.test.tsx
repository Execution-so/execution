/**
 * Tests for TeamDashboardPage (Task 28).
 *
 * Like MomentumPage, the page pulls in the full AppLayout + YourWeekHero
 * (SSE) + PaceNudgesRail (React Query). We mock at the module boundary so
 * the tests focus on team resolution + branch rendering.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithProviders, screen, within, fireEvent } from "@/test/test-utils";
import posthog from "posthog-js";
import type { TeamDashboardData } from "@/hooks/use-team-dashboard";
import type { DriftFinding } from "@/hooks/use-drift-radar";
import type { ForYouPayload } from "@/hooks/use-for-you";
import type { TeamMomentumPayload } from "@/hooks/use-team-momentum";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { resolveActiveTeamId } from "./TeamDashboardPage";

/* ─── Mocks ─────────────────────────────────────────────────────────── */

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => (
    <div data-testid="stub-app-layout">{children}</div>
  ),
  usePace: () => ({ openChat: vi.fn() }),
}));

vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

// wouter's `useSearch` returns the URL query string without the leading "?".
const mockUseSearch = vi.fn();
vi.mock("wouter", async () => {
  const actual = await vi.importActual<typeof import("wouter")>("wouter");
  return {
    ...actual,
    useSearch: () => mockUseSearch(),
  };
});

vi.mock("@/hooks/use-dashboard-prefs", () => ({
  useDashboardPrefs: () => ({ dashboardDefault: null, dashboardAttentionSlots: null }),
  useUpdateDashboardPrefs: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowPadY: 10, cardPad: 14, cardStackGap: 14 }),
}));

// YourWeekHero opens an SSE; stub it for these tests.
vi.mock("@/hooks/use-team-narrative", () => ({
  useTeamNarrative: () => ({ status: "idle", narrative: null }),
}));

// PaceNudgesRail consumes usePaceNudges; stub to a quiet empty state.
vi.mock("@/hooks/use-pace-nudges", () => ({
  usePaceNudges: () => ({
    data: { nudges: [] },
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

// Momentum pattern (T17): mock the page's data hooks directly with vi.fn()
// fixtures instead of MSW handlers, so the stat-row numbers (E5) are
// deterministic per test.
const mockUseTeamDashboard = vi.fn();
vi.mock("@/hooks/use-team-dashboard", () => ({
  useTeamDashboard: (...args: unknown[]) => mockUseTeamDashboard(...args),
}));

const mockUseForYou = vi.fn();
vi.mock("@/hooks/use-for-you", () => ({
  useForYou: () => mockUseForYou(),
}));

const mockUseTeamMomentum = vi.fn();
vi.mock("@/hooks/use-team-momentum", () => ({
  useTeamMomentum: (...args: unknown[]) => mockUseTeamMomentum(...args),
}));

// Only useInviteMember is imported from use-api by this page; no other
// team-dashboard component reaches into use-api, so mocking the whole
// module for this file is safe.
const mockUseInviteMember = vi.fn();
vi.mock("@/hooks/use-api", () => ({
  useInviteMember: () => mockUseInviteMember(),
}));

import TeamDashboardPage from "./TeamDashboardPage";

/* ─── Fixtures ──────────────────────────────────────────────────────── */

type FakeTeam = { id: string; name: string; color: string | null; isDefault: boolean };

function team(id: string, name: string, opts: Partial<FakeTeam> = {}): FakeTeam {
  return { id, name, color: opts.color ?? null, isDefault: opts.isDefault ?? false };
}

function authFixture(overrides: Partial<{
  workspaceId: string | null;
  role: string;
  workspaceTeams: FakeTeam[];
  myTeams: FakeTeam[];
  activeTeamId: string | null;
  user: { id: string; fullName?: string; email?: string } | null;
}> = {}) {
  // `?? "ws-test"` would coerce an explicit `workspaceId: null` back to
  // "ws-test" (null is nullish), making "no workspace" untestable. Only
  // fall back to the default when the caller omitted the key entirely.
  const workspaceId =
    overrides.workspaceId === undefined ? "ws-test" : overrides.workspaceId;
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
          subscriptionTier: "pro_plus",
        }
      : null,
    workspaces: [],
    activeTeamId: overrides.activeTeamId ?? null,
    workspaceTeams: overrides.workspaceTeams ?? [],
    myTeams: overrides.myTeams ?? [],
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

function makeDriftFinding(overrides: Partial<DriftFinding> & { id: string }): DriftFinding {
  return {
    workspaceId: "ws-test",
    initiativeId: null,
    objectiveId: null,
    signalType: "composite",
    driftScore: "62",
    severity: "high",
    signalBreakdown: {} as DriftFinding["signalBreakdown"],
    signalAgreementCount: 1,
    claim: "PR cadence dropped",
    evidence: [],
    suggestedAction: null,
    status: "new",
    snoozedUntil: null,
    periodStart: "2026-08-01",
    periodEnd: "2026-08-07",
    computedAt: "2026-08-07T00:00:00Z",
    createdAt: "2026-08-07T00:00:00Z",
    updatedAt: "2026-08-07T00:00:00Z",
    ...overrides,
  };
}

const engTeamData: TeamDashboardData = {
  team: {
    id: "eng",
    name: "Engineering",
    color: null,
    memberCount: 4,
    planCount: 1,
    daysRemaining: null,
    forecastFinalPct: null,
  },
  keyResults: [
    {
      id: "kr-1",
      title: "Grow qualified pipeline",
      status: "on_track",
      progressPct: 62,
      objectiveTitle: "Accelerate growth",
      planName: "Q3 plan",
      isPast: false,
      ownerName: "Alice Smith",
      currentValue: "620",
      targetValue: "1000",
      unit: "count",
    },
    {
      id: "kr-2",
      title: "Reduce churn",
      status: "at_risk",
      progressPct: 30,
      objectiveTitle: "Retention",
      planName: "Q3 plan",
      isPast: false,
      ownerName: "Bob Jones",
      currentValue: "3",
      targetValue: "2",
      unit: "%",
    },
  ],
  initiativeCounts: { active: 2, blocked: 1, planned: 1, completed: 0 },
  drift: {
    items: [
      makeDriftFinding({ id: "d1" }),
      makeDriftFinding({ id: "d2", severity: "medium", claim: "KR may slip" }),
    ],
    count: 2,
  },
  recentActivity: { items: [], count: 0 },
  velocity: { current: 12, deltaPct: 8, trend: "up", sparkline: [4, 6, 8, 12] },
  yourInitiatives: [
    {
      id: "i1",
      title: "Finish new corporate website",
      status: "in_progress",
      progressPct: 62,
      krLabel: "Grow qualified pipeline",
      dueDate: "May 24",
    },
  ],
  ownerStats: { ownedKrs: 1, ownedInitiatives: 1, updatesDue: 0 },
};

const EMPTY_FOR_YOU: ForYouPayload = {
  overdue: { items: [], count: 0 },
  needsApproval: { items: [], count: 0 },
  mentions: { items: [], count: 0 },
  dueSoon: { items: [], count: 0 },
  yourInitiatives: { items: [], count: 0 },
  nudges: { items: [], count: 0 },
  totalUnread: 0,
  meta: { planCreatedAt: null, hasAnyIntegration: false, recentlyConnectedIntegration: null },
};

const engMomentum: TeamMomentumPayload = {
  mates: [],
  totalCount: 4,
};

beforeEach(() => {
  mockUseAuth.mockReset();
  mockUseSearch.mockReset();
  mockUseSearch.mockReturnValue("");
  (posthog.capture as ReturnType<typeof vi.fn>).mockClear();

  mockUseTeamDashboard.mockReset();
  mockUseTeamDashboard.mockReturnValue({ data: engTeamData, isLoading: false });

  mockUseForYou.mockReset();
  mockUseForYou.mockReturnValue({ data: EMPTY_FOR_YOU, isLoading: false });

  mockUseTeamMomentum.mockReset();
  mockUseTeamMomentum.mockReturnValue({ data: engMomentum, isLoading: false });

  mockUseInviteMember.mockReset();
  mockUseInviteMember.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({ invitation: { id: "inv-1" } }),
    isPending: false,
    isError: false,
    error: null,
  });
});

const ENG_TEAM = team("eng", "Engineering");
const COMPANY_TEAM = team("company", "Company", { isDefault: true });

/** Momentum-pattern render helper (T17): sets up a populated team pool by
 * default, or an empty one (no resolvable team) when `team: null`. */
function renderTeam(opts: { team?: null } = {}) {
  mockUseAuth.mockReturnValue(
    opts.team === null
      ? authFixture({ workspaceTeams: [], myTeams: [] })
      : authFixture({ workspaceTeams: [ENG_TEAM, COMPANY_TEAM], myTeams: [ENG_TEAM, COMPANY_TEAM] }),
  );
  return renderWithProviders(<TeamDashboardPage />);
}

/* ─── resolveActiveTeamId pure tests ────────────────────────────────── */

describe("resolveActiveTeamId", () => {
  const t1 = team("t1", "Engineering");
  const t2 = team("t2", "Company", { isDefault: true });
  const t3 = team("t3", "GTM");

  it("prefers the URL query param when present in the pool", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: "t3",
        isAdmin: true,
        workspaceTeams: [t1, t2, t3],
        myTeams: [],
        activeTeamId: "t1",
      }),
    ).toBe("t3");
  });

  it("ignores the URL query param when team is not in the pool", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: "tX",
        isAdmin: false,
        workspaceTeams: [t1, t2, t3],
        myTeams: [t2],
        activeTeamId: null,
      }),
    ).toBe("t2");
  });

  it("falls back to active team from auth context", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: null,
        isAdmin: true,
        workspaceTeams: [t1, t2, t3],
        myTeams: [],
        activeTeamId: "t3",
      }),
    ).toBe("t3");
  });

  it("falls back to the default team when no active team", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: null,
        isAdmin: true,
        workspaceTeams: [t1, t2, t3],
        myTeams: [],
        activeTeamId: null,
      }),
    ).toBe("t2");
  });

  it("falls back to the first team when there is no default", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: null,
        isAdmin: true,
        workspaceTeams: [t1, t3],
        myTeams: [],
        activeTeamId: null,
      }),
    ).toBe("t1");
  });

  it("returns null when the pool is empty", () => {
    expect(
      resolveActiveTeamId({
        teamFromQuery: null,
        isAdmin: false,
        workspaceTeams: [],
        myTeams: [],
        activeTeamId: null,
      }),
    ).toBeNull();
  });

  it("restricts non-admins to myTeams", () => {
    const myTeam = team("t-mine", "Mine", { isDefault: true });
    expect(
      resolveActiveTeamId({
        teamFromQuery: null,
        isAdmin: false,
        workspaceTeams: [t1, t2, t3],
        myTeams: [myTeam],
        activeTeamId: "t1",
      }),
    ).toBe("t-mine");
  });
});

/* ─── Page rendering ────────────────────────────────────────────────── */

describe("TeamDashboardPage", () => {
  const engTeam = team("eng", "Engineering");
  const companyTeam = team("company", "Company", { isDefault: true });

  it("renders the loading shell when there is no workspace", () => {
    mockUseAuth.mockReturnValue(authFixture({ workspaceId: null }));
    renderWithProviders(<TeamDashboardPage />);
    expect(screen.getByTestId("team-dashboard-loading")).toBeInTheDocument();
  });

  it("shows the empty sentence, not an indefinite spinner, when no teams are resolvable (6a state table)", () => {
    mockUseAuth.mockReturnValue(
      authFixture({ workspaceTeams: [], myTeams: [] }),
    );
    renderWithProviders(<TeamDashboardPage />);
    expect(screen.queryByTestId("team-dashboard-loading")).not.toBeInTheDocument();
    expect(screen.getByText(/Your week is empty/)).toBeInTheDocument();
  });

  it("renders the page body when a team resolves", () => {
    mockUseAuth.mockReturnValue(
      authFixture({
        workspaceTeams: [engTeam, companyTeam],
        myTeams: [engTeam, companyTeam],
      }),
    );
    renderWithProviders(<TeamDashboardPage />);

    expect(screen.getByTestId("team-dashboard-page")).toBeInTheDocument();
    expect(screen.getByTestId("team-context-bar")).toBeInTheDocument();
    expect(screen.getByTestId("team-dashboard-rail")).toBeInTheDocument();
  });

  it("reads ?team= from the URL and uses it as the active team", () => {
    mockUseSearch.mockReturnValue("team=eng");
    mockUseAuth.mockReturnValue(
      authFixture({
        workspaceTeams: [engTeam, companyTeam],
        myTeams: [engTeam, companyTeam],
        activeTeamId: "company",
      }),
    );
    renderWithProviders(<TeamDashboardPage />);

    // YourWeekHero gets the active team name in its body — assert via the
    // header strip which contains the active team's name (twice in the free
    // edition, where no Pace narrative replaces the fallback line).
    expect(screen.getAllByText("Engineering").length).toBeGreaterThan(0);
  });

  it("defaults to the default team when ?team= is absent", () => {
    mockUseAuth.mockReturnValue(
      authFixture({
        workspaceTeams: [engTeam, companyTeam],
        myTeams: [engTeam, companyTeam],
        activeTeamId: null,
      }),
    );
    renderWithProviders(<TeamDashboardPage />);

    // Default team ("Company") should be active. There are multiple
    // occurrences (chip + hero title), so use getAllByText.
    expect(screen.getAllByText("Company").length).toBeGreaterThan(0);
  });

  it("renders the topbar breadcrumb as Team / Your week (spec 6.9; no Home segment)", () => {
    mockUseAuth.mockReturnValue(
      authFixture({
        workspaceTeams: [engTeam, companyTeam],
        myTeams: [engTeam, companyTeam],
      }),
    );
    renderWithProviders(<TeamDashboardPage />);

    const topbar = screen.getByTestId("topbar-slot");
    expect(topbar).toHaveTextContent("Team");
    expect(topbar).toHaveTextContent("Your week");
    expect(topbar).not.toHaveTextContent("Home");
  });

  it("syncs the resolved team to AuthContext.activeTeamId", () => {
    const setActiveTeamId = vi.fn();
    const base = authFixture({
      workspaceTeams: [engTeam, companyTeam],
      myTeams: [engTeam, companyTeam],
      activeTeamId: null,
    });
    mockUseAuth.mockReturnValue({ ...base, setActiveTeamId });
    mockUseSearch.mockReturnValue("team=eng");

    renderWithProviders(<TeamDashboardPage />);

    expect(setActiveTeamId).toHaveBeenCalledWith("eng");
  });

  it("emits dashboard_view on mount with surface=team, state=populated", () => {
    mockUseAuth.mockReturnValue(
      authFixture({
        workspaceTeams: [engTeam, companyTeam],
        myTeams: [engTeam, companyTeam],
      }),
    );
    renderWithProviders(<TeamDashboardPage />);

    expect(posthog.capture).toHaveBeenCalledWith("dashboard_view", {
      surface: "team",
      state: "populated",
      workspaceId: "ws-test",
    });
  });

  // ── Task 17 (rebrand phase 3, spec 6.9, E5, G2) ──────────────────────

  it("renders the headline, four stats from page data and ruled sections (E5, G2)", async () => {
    renderTeam();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/./);
    const stats = screen.getByTestId("team-stat-row");
    expect(within(stats).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      "Velocity",
      "KRs on track",
      "Open drift",
      "Your initiatives",
    ]);
    expect(screen.getByTestId("team-main").querySelectorAll(".card").length).toBe(0);
    expect(screen.getByRole("button", { name: "Invite teammate" })).toBeInTheDocument();
  });

  it("no team data: the empty sentence and the team switcher hint", async () => {
    renderTeam({ team: null });
    expect(await screen.findByText(/Your week is empty/)).toBeInTheDocument();
  });

  it("computes all four stat numbers from the page's own data, not a separate query (E5)", async () => {
    renderTeam();
    const stats = await screen.findByTestId("team-stat-row");
    // engTeamData: velocity current 12 / +8%; kr-1 on_track, kr-2 at_risk;
    // 2 drift findings; 1 owned initiative.
    const velocity = within(stats).getByRole("group", { name: "Velocity" });
    expect(velocity).toHaveTextContent("12");
    expect(velocity).toHaveTextContent("+8%");
    expect(within(stats).getByRole("group", { name: "KRs on track" })).toHaveTextContent("1");
    expect(within(stats).getByRole("group", { name: "Open drift" })).toHaveTextContent("2");
    expect(within(stats).getByRole("group", { name: "Your initiatives" })).toHaveTextContent("1");
  });

  it("shows activity times as relative and Key Result values as written, with their unit", async () => {
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    mockUseTeamDashboard.mockReturnValue({
      data: {
        ...engTeamData,
        keyResults: [{ ...engTeamData.keyResults[0], currentValue: "40.00", targetValue: "100.00", unit: "teams" }],
        recentActivity: {
          items: [{ id: "a1", eventType: "plan_created", entityType: "plan", entityId: "p1", payload: {}, createdAt: hourAgo, userId: "u1", userFullName: "Alice Smith", userAvatarUrl: null }],
          count: 1,
        },
      },
      isLoading: false,
    });
    renderTeam();
    expect(await screen.findByText("about 1 hour ago")).toBeInTheDocument();
    expect(screen.queryByText(hourAgo)).not.toBeInTheDocument();
    expect(screen.getByText(/40 teams/)).toBeInTheDocument();
  });

  it("Invite teammate opens the existing InviteMemberDialog", async () => {
    renderTeam();
    fireEvent.click(await screen.findByRole("button", { name: "Invite teammate" }));
    expect(await screen.findByText("Invite a teammate")).toBeInTheDocument();
  });

  it("renders the main-column cards with zero internal card boxes (frame=none)", async () => {
    renderTeam();
    const main = await screen.findByTestId("team-main");
    expect(within(main).getByTestId("your-initiatives-card")).toBeInTheDocument();
    expect(within(main).getByTestId("team-key-results-card")).toBeInTheDocument();
    expect(within(main).getByTestId("team-drift-card")).toBeInTheDocument();
    expect(within(main).getByTestId("team-recent-activity-card")).toBeInTheDocument();
    expect(main.querySelectorAll(".card").length).toBe(0);
  });

  it("a Key Result nobody measured (the server sends current as \"\") says no baseline yet, not 0 or 0%", async () => {
    mockUseTeamDashboard.mockReturnValue({
      data: {
        ...engTeamData,
        keyResults: [
          engTeamData.keyResults[0],
          { ...engTeamData.keyResults[0], id: "kr-3", title: "Triple weekly active users", progressPct: 0, currentValue: "", targetValue: "900" },
        ],
      },
      isLoading: false,
    });
    renderTeam();
    const rows = await screen.findAllByTestId("team-kr-row");
    expect(rows[1]).toHaveTextContent("No baseline yet / 900");
    expect(rows[1]).not.toHaveTextContent("%");
    // The measured row renders as before.
    expect(rows[0]).toHaveTextContent("620 / 1000");
    expect(rows[0]).toHaveTextContent("62%");
  });

});
