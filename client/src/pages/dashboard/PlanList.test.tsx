import { isCloud } from "@/test/test-utils";
/**
 * Page test for PlanList (Task 13, spec 6.4, E8).
 *
 * Written RED against today's markup before the restyle (the old v2-token
 * layout has a tablist view toggle with icons, no labelled filter input, no
 * data-backed h1 sentence and no `plan-row-<id>` test ids) so the restyle
 * turns it GREEN. Mock pattern (stub AppLayout / TopbarSlot, mock useAuth)
 * follows MomentumPage.test.tsx / DriftRadar.test.tsx / Roadmap.test.tsx.
 *
 * Fixture shapes are the REAL hook response shapes, not a sketch:
 * - `usePlans` -> `{ plans: Plan[] }` (server/routes/plans.ts:260, no
 *   success/data envelope).
 * - `useStrategyHierarchy` -> `StrategyHierarchyData` directly (default
 *   queryFn, no envelope).
 * - `usePlanInitiativeCounts` -> `{ success, data: { planId, count }[] }`.
 * - `useInitiatives` -> `{ initiatives: Initiative[] }`.
 * - `useTeams` -> `{ teams: Team[] }`.
 * - `useDriftFindings` -> `{ success, data: { items, count } }`, unwrapped
 *   to an array by the hook.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { renderWithProviders, screen, within, fireEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import type { Plan, Initiative, KeyResult, Objective, Team, StrategyHierarchyData } from "@/hooks/use-api";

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

// R20: the Plans page mounts the Momentum narrative hook (SSE) for the
// `PACE · PLANS READ` line; stub it so the page test never mints a token.
const mockNarrative = vi.fn(() => ({ status: "idle", narrative: null }));
vi.mock("@/hooks/use-dashboard-narrative", () => ({
  useDashboardNarrative: () => mockNarrative(),
}));

import PlanList from "./PlanList";

/* ─── Fixtures ──────────────────────────────────────────────────────── */

const WS_ID = "w1";

function makePlan(overrides: Partial<Plan> & { id: string; name: string }): Plan {
  return {
    workspaceId: WS_ID,
    parentPlanId: null,
    teamId: "team-1",
    description: null,
    ownerId: "u1",
    timePeriodStart: "2026-07-01",
    timePeriodEnd: "2026-09-30",
    status: "active",
    visibility: "team",
    progressPercentage: "42",
    orderIndex: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeKeyResult(overrides: Partial<KeyResult> & { id: string; title: string }): KeyResult {
  return {
    objectiveId: "obj-1",
    description: null,
    ownerId: "u1",
    baseline: "0",
    target: "100",
    currentValue: "40",
    progressPercentage: "40",
    unit: null,
    status: "on_track",
    weight: "1",
    measurementFrequency: "weekly",
    orderIndex: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

const P1 = makePlan({ id: "p1", name: "Q3 2026 growth plan" });
const P2 = makePlan({ id: "p2", name: "Support readiness", status: "draft", progressPercentage: "0" });

const HIERARCHY: StrategyHierarchyData = {
  companyTeam: { id: "team-1", workspaceId: WS_ID, parentTeamId: null, name: "Company", description: null, color: null, isDefault: true, orderIndex: 0, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
  companyPlans: [
    {
      ...P1,
      objectives: [
        {
          id: "o1",
          planId: "p1",
          title: "Build enough supply density",
          description: null,
          ownerId: null,
          orderIndex: 0,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          keyResults: [
            makeKeyResult({ id: "kr1", title: "Grow active drivers" }),
            makeKeyResult({ id: "kr2", title: "Cut cancel rate" }),
          ] as (KeyResult & { keyResults?: KeyResult[] })[],
        } as unknown as Objective & { keyResults: KeyResult[] },
      ],
    },
  ],
  teamPlans: [
    {
      ...P2,
      objectives: [
        {
          id: "o2",
          planId: "p2",
          title: "Ship the readiness checklist",
          description: null,
          ownerId: null,
          orderIndex: 0,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          keyResults: [makeKeyResult({ id: "kr3", title: "Close open gaps" })],
        } as unknown as Objective & { keyResults: KeyResult[] },
      ],
    },
  ],
  teams: [],
  krRelationships: [],
};

function makeInitiative(overrides: Partial<Initiative> & { id: string; title: string }): Initiative {
  return {
    workspaceId: WS_ID,
    teamId: "team-1",
    description: null,
    ownerId: "u1",
    status: "in_progress",
    startDate: null,
    endDate: null,
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ownerName: null,
    ownerAvatarUrl: null,
    assignees: [],
    keyResultIds: [],
    ...overrides,
  };
}

const TEAMS: Team[] = [
  { id: "team-1", workspaceId: WS_ID, parentTeamId: null, name: "Company", description: null, color: "#5B2AC4", isDefault: true, orderIndex: 0, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
];

function mockAll() {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [P1, P2] } })),
    http.get(`/api/workspaces/${WS_ID}/initiatives`, () =>
      HttpResponse.json({ success: true, data: { initiatives: [makeInitiative({ id: "i1", title: "Ship checklist" })] } }),
    ),
    http.get(`/api/workspaces/${WS_ID}/plans/strategy-hierarchy`, () => HttpResponse.json({ success: true, data: HIERARCHY })),
    http.get(`/api/workspaces/${WS_ID}/plans/initiative-counts`, () =>
      HttpResponse.json({ success: true, data: [{ planId: "p1", count: 1 }] }),
    ),
    http.get(`/api/workspaces/${WS_ID}/teams`, () => HttpResponse.json({ success: true, data: { teams: TEAMS } })),
    http.get(`/api/workspaces/${WS_ID}/drift-radar/findings`, () =>
      HttpResponse.json({ success: true, data: { items: [], count: 0 } }),
    ),
  );
}

function authFixture() {
  return {
    user: { id: "u1", fullName: "Sohaib Thiab", email: "sohaib@example.com" },
    currentWorkspace: {
      id: WS_ID,
      name: "Acme",
      slug: "acme",
      avatarUrl: null,
      plan: "pro_plus",
      role: "owner",
      subscriptionTier: "pro_plus",
    },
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

function renderPlans() {
  // `useStrategyHierarchy` and `useTeams` have no per-hook queryFn - they rely
  // on the app's default queryFn (queryClient.ts). test-utils's client omits
  // it, so both would error out silently (hierarchyData stays undefined) and
  // the counts headline would read "0 key results" against a real workspace.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { queryFn: getQueryFn({ on401: "throw" }), retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return renderWithProviders(<PlanList />, { initialPath: "/plans", queryClient });
}

beforeEach(() => {
  mockUseAuth.mockReset();
  mockUseAuth.mockReturnValue(authFixture());
  mockAll();
});

/* ─── Tests ─────────────────────────────────────────────────────────── */

describe("PlanList page (6.4, E8)", () => {
  it("renders the counts headline, the view seg, the labelled filter and the status chips", async () => {
    renderPlans();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "2 plans, 3 key results, 1 initiative this quarter.",
    );
    const seg = screen.getByRole("group", { name: "View" });
    const labels = within(seg).getAllByRole("button").map((b) => b.textContent);
    expect(labels[0]).toBe("List");
    expect(labels.at(-1)).toBe("Timeline");
    expect(screen.getByLabelText("Filter plans")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /At risk/ })).toBeInTheDocument();
  });

  it("the owner chip shows the owner's initial, not the first character of their id", async () => {
    server.use(
      http.get(`/api/workspaces/${WS_ID}/members`, () =>
        HttpResponse.json({ success: true, data: { members: [{ userId: "u1", email: "z@example.test", fullName: "Zara Owner", avatarUrl: null, role: "owner" }] } }),
      ),
    );
    renderPlans();
    const row = await screen.findByTestId("plan-row-p1");
    // The row's last .mono-node is the Owners cell (the first is the plan glyph).
    await waitFor(() => expect(Array.from(row.querySelectorAll(".mono-node")).at(-1)).toHaveTextContent("Z"));
  });

  it("expands a plan row to its objectives", async () => {
    renderPlans();
    const row = await screen.findByTestId("plan-row-p1");
    fireEvent.click(within(row).getByRole("button", { name: /Expand/ }));
    expect(await screen.findByText("Build enough supply density")).toBeInTheDocument();
  });

  it("zero plans: the two create buttons and no table", async () => {
    server.use(http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })));
    renderPlans();
    expect(await screen.findByText(/No plans yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Draft with Pace" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("no match: clear filters keeps the chips and resets the insight filter", async () => {
    renderPlans();
    fireEvent.change(await screen.findByLabelText("Filter plans"), { target: { value: "zzz" } });
    fireEvent.change(screen.getByLabelText("Insight"), { target: { value: "atRisk" } });
    expect(await screen.findByText("No plans match.")).toBeInTheDocument();
    expect(screen.getByTestId("plan-status-chips")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByTestId("plan-row-p1")).toBeInTheDocument();
    expect(screen.getByLabelText("Insight")).toHaveValue("");
  });

  it.runIf(isCloud)("R20: the Pace read sits under the table once Pace has text, and not before", async () => {
    mockNarrative.mockReturnValue({ status: "idle", narrative: null });
    const first = renderPlans();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("plans-pace-read")).toBeNull();
    first.unmount();

    mockNarrative.mockReturnValue({
      status: "cached",
      narrative: {
        id: "n1",
        surface: "dashboard",
        variant: "narrative",
        sentences: [{ text: "Q3 has had no check-in in 12 days.", citations: [] }],
        proposedAction: null,
        computedAt: "2026-09-03T00:00:00.000Z",
        staleAfter: "2026-09-04T00:00:00.000Z",
      },
    } as never);
    renderPlans();
    const read = await screen.findByTestId("plans-pace-read");
    expect(read).toHaveTextContent("Q3 has had no check-in in 12 days.");
    const table = screen.getByRole("table");
    expect(table.compareDocumentPosition(read) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("a Key Result nobody measured is left out, never counted as 0", () => {
    const unmeasured = (id: string, title: string) =>
      makeKeyResult({ id, title, baseline: null, currentValue: null, progressPercentage: "0", status: "not_started" });
    // o1 (plan p1): one measured Key Result at 40% and one nobody measured.
    // o2 (plan p2): only a Key Result nobody measured.
    function serveHierarchy(o1Krs: KeyResult[], o2Krs: KeyResult[]) {
      const withKrs = (p: StrategyHierarchyData["companyPlans"][number], krs: KeyResult[]) => ({
        ...p,
        objectives: p.objectives.map((o) => ({ ...o, keyResults: krs })),
      });
      const data: StrategyHierarchyData = {
        ...HIERARCHY,
        companyPlans: [withKrs(HIERARCHY.companyPlans[0], o1Krs)],
        teamPlans: [withKrs(HIERARCHY.teamPlans[0], o2Krs)],
      };
      server.use(
        http.get(`/api/workspaces/${WS_ID}/plans/strategy-hierarchy`, () => HttpResponse.json({ success: true, data })),
      );
    }
    const objectiveRow = (title: string) => screen.getByText(title).parentElement as HTMLElement;
    const avgTile = () => screen.getByText("AVG PROGRESS").parentElement as HTMLElement;

    it("the expanded objective averages only measured Key Results, and one with none measured says no baseline yet", async () => {
      serveHierarchy(
        [makeKeyResult({ id: "kr1", title: "Grow active drivers" }), unmeasured("kr2", "Cut cancel rate")],
        [unmeasured("kr3", "Close open gaps")],
      );
      renderPlans();
      fireEvent.click(within(await screen.findByTestId("plan-row-p1")).getByRole("button", { name: /Expand/ }));
      fireEvent.click(within(screen.getByTestId("plan-row-p2")).getByRole("button", { name: /Expand/ }));
      await screen.findByText("Build enough supply density");
      // Measured at 40% and one unmeasured: 40%, not 20%.
      expect(objectiveRow("Build enough supply density")).toHaveTextContent("40%");
      const empty = objectiveRow("Ship the readiness checklist");
      expect(empty).toHaveTextContent("No baseline yet");
      expect(empty).not.toHaveTextContent("%");
    });

    it.runIf(isCloud)("Strategy map AVG PROGRESS leaves unmeasured Key Results out, and says not measured yet when none is", async () => {
      serveHierarchy(
        [makeKeyResult({ id: "kr1", title: "Grow active drivers" }), unmeasured("kr2", "Cut cancel rate")],
        [unmeasured("kr3", "Close open gaps")],
      );
      const first = renderPlans();
      fireEvent.click(within(await screen.findByRole("group", { name: "View" })).getByRole("button", { name: "Strategy map" }));
      // One measured at 40% and two unmeasured: 40%, not 13%.
      await waitFor(() => expect(avgTile()).toHaveTextContent("40%"));
      first.unmount();

      serveHierarchy([unmeasured("kr1", "Grow active drivers")], [unmeasured("kr3", "Close open gaps")]);
      renderPlans();
      fireEvent.click(within(await screen.findByRole("group", { name: "View" })).getByRole("button", { name: "Strategy map" }));
      await screen.findByText("Grow active drivers");
      expect(avgTile()).toHaveTextContent("Not measured yet");
      expect(avgTile()).not.toHaveTextContent("%");
    });
  });

  it("insight filter (D2): selecting At risk narrows the rows, clearing it restores them", async () => {
    const p3 = makePlan({ id: "p3", name: "Ops backlog", status: "at_risk" });
    server.use(http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [P1, P2, p3] } })));
    renderPlans();
    await screen.findByTestId("plan-row-p1");
    expect(screen.getByTestId("plan-row-p3")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Insight"), { target: { value: "atRisk" } });
    await waitFor(() => expect(screen.queryByTestId("plan-row-p1")).not.toBeInTheDocument());
    expect(screen.queryByTestId("plan-row-p2")).not.toBeInTheDocument();
    expect(screen.getByTestId("plan-row-p3")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Insight"), { target: { value: "" } });
    expect(await screen.findByTestId("plan-row-p1")).toBeInTheDocument();
    expect(screen.getByTestId("plan-row-p2")).toBeInTheDocument();
  });
});
