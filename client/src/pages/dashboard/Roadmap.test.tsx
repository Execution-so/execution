/**
 * Page test for Roadmap (Task 16, rebrand phase 3, spec 6.8, E8).
 *
 * Written RED against today's markup first: today the view toggle is a
 * `role="tablist"`, the h1 is `buildHeaderTitle(range)` ("2026 Roadmap"),
 * and `RoadmapInitiativeBar`'s visual bar is a plain `<div>` with no
 * accessible name — none of that matches the assertions below.
 *
 * Fixtures mirror the REAL `RoadmapData` shape from `useRoadmapData` in
 * `client/src/hooks/use-api.ts` (swimLanes / undatedInitiatives / dependencies
 * / topLevelPlans, no success/data envelope — the hook's queryFn returns
 * `res.json()` directly). Mock pattern (stub AppLayout / TopbarSlot, mock
 * useAuth) follows MomentumPage.test.tsx.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import { renderWithProviders, screen, within, fireEvent, waitFor } from "@/test/test-utils";
import { TEAM_COLORS } from "@/lib/design-tokens";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import type { Initiative, KeyResult, RoadmapData } from "@/hooks/use-api";
import { parseRoadmapConfig, type RoadmapConfig, type SavedRoadmap } from "@shared/roadmaps";
import { barPaletteFor } from "@/components/roadmap/bar-styling";
import { addDays, todayLocal } from "@/components/roadmap/board-columns";
import { toast } from "sonner";
import { useLocation, useSearch } from "wouter";

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => (
    <div data-testid="stub-app-layout">{children}</div>
  ),
}));

vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// The arrow layer needs a measured body; jsdom measures nothing, so the size is
// stubbed and the layer records the positions the page hands it.
const dep = vi.hoisted(() => ({ props: null as null | {
  initiativePositions: Map<string, { topPx: number }>;
  initiativeKrMap: Map<string, string>;
  collapsedLanes: Set<string>;
} }));
vi.mock("@/components/roadmap/RoadmapDependencyLayer", () => ({
  RoadmapDependencyLayer: (p: typeof dep.props) => {
    dep.props = p;
    return null;
  },
}));
vi.mock("@/hooks/use-resize-observer", () => ({
  useResizeObserver: () => [{ current: null }, { width: 1200, height: 600 }],
}));

vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { ...actual.toast, success: vi.fn(), error: vi.fn(), message: vi.fn() }) };
});

const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

import { setViewportWidth } from "@/test/viewport";
import Roadmap from "./Roadmap";

/* ─── Fixtures ──────────────────────────────────────────────────────── */

const WS_ID = "w1";

function makeInitiative(overrides: Partial<Initiative> & { id: string; title: string }): Initiative {
  return {
    workspaceId: WS_ID,
    teamId: "team-1",
    description: null,
    ownerId: "u1",
    status: "not_started",
    startDate: null,
    endDate: null,
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    // Recent — lane-activity.ts auto-collapses swim lanes with no initiative
    // activity in the last 30 days into `inactiveLanes`, which `swimLanes`
    // (the h1 count source) excludes by default.
    updatedAt: new Date().toISOString(),
    ownerName: null,
    ownerAvatarUrl: null,
    assignees: [],
    keyResultIds: [],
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
    // Recent — lane-activity.ts auto-collapses swim lanes with no initiative
    // activity in the last 30 days into `inactiveLanes`, which `swimLanes`
    // (the h1 count source) excludes by default.
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

const ROADMAP_DATA: RoadmapData = {
  swimLanes: [
    {
      keyResult: makeKeyResult({ id: "kr-1", title: "Grow qualified pipeline" }),
      objectiveTitle: "Accelerate growth",
      objectiveId: "obj-1",
      planId: "plan-1",
      planName: "Q3 plan",
      initiatives: [
        makeInitiative({
          id: "init-1",
          title: "Creative vetting pipeline",
          status: "in_progress",
          startDate: "2026-07-01",
          endDate: "2026-09-15",
          progressPercentage: "40",
          ownerName: "Alice Smith",
          keyResultIds: ["kr-1"],
        }),
        makeInitiative({
          id: "init-2",
          title: "Localize onboarding flow",
          status: "not_started",
          startDate: "2026-08-01",
          endDate: "2026-10-01",
          keyResultIds: ["kr-1"],
        }),
      ],
    },
  ],
  undatedInitiatives: [],
  dependencies: [],
  topLevelPlans: [],
};

function mockRoadmapData(data: RoadmapData = ROADMAP_DATA) {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/initiatives/roadmap-data`, () => HttpResponse.json({ success: true, data: data })),
  );
}

function mockAncillary() {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/drift-radar/findings`, () =>
      HttpResponse.json({ success: true, data: { items: [], count: 0 } }),
    ),
    http.get(`/api/workspaces/${WS_ID}/initiative-dependencies`, () => HttpResponse.json({ success: true, data: [] })),
    http.get("/api/users/me/preferences", () => HttpResponse.json({ success: true, data: {} })),
  );
}

function authFixture() {
  return {
    user: { id: "u-1", fullName: "Sohaib Thiab", email: "sohaib@example.com" },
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

const BASE_CONFIG = parseRoadmapConfig({});

function savedRoadmap(config: Partial<RoadmapConfig> = {}, extra: Partial<SavedRoadmap> = {}): SavedRoadmap {
  return {
    id: "rm-1",
    name: "All initiatives",
    viewType: "timeline",
    config: { ...BASE_CONFIG, ...config },
    isBuiltIn: true,
    createdBy: null,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    removed: { teamIds: [], ownerIds: [], planIds: [] },
    shared: false,
    ...extra,
  };
}

function mockSaved(config: Partial<RoadmapConfig> = {}, extra: Partial<SavedRoadmap> = {}) {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/roadmaps/:id`, () => HttpResponse.json({ success: true, data: savedRoadmap(config, extra) })),
    http.get(`/api/workspaces/${WS_ID}/roadmaps/:id/share`, () =>
      HttpResponse.json({ success: true, data: { shared: false, createdAt: null } }),
    ),
  );
}

const TEAMS = [
  { id: "team-1", name: "Growth", color: "rgb(10, 20, 30)", isDefault: false },
  { id: "team-2", name: "Platform", color: "rgb(40, 50, 60)", isDefault: false },
  { id: "team-co", name: "Company", color: null, isDefault: true },
];

function mockTeams() {
  server.use(
    http.get(`/api/workspaces/${WS_ID}/teams`, () => HttpResponse.json({ success: true, data: { teams: TEAMS } })),
    http.get(`/api/workspaces/${WS_ID}/members`, () => HttpResponse.json({ success: true, data: { members: [] } })),
  );
}

function renderRoadmap(path = "/roadmap/default") {
  return renderWithProviders(<Roadmap />, { initialPath: path });
}

beforeEach(() => {
  mockUseAuth.mockReset();
  mockUseAuth.mockReturnValue(authFixture());
  mockAncillary();
  mockRoadmapData();
  mockSaved();
  mockTeams();
  dep.props = null;
  // jsdom has no matchMedia; the side panels dock as an aside at 1200px and wider.
  setViewportWidth(1440);
});

/* ─── Tests ─────────────────────────────────────────────────────────── */

describe("Roadmap", () => {
  it("renders the headline, the four-view seg and named bar buttons", async () => {
    renderRoadmap();

    expect(
      await screen.findByRole("heading", { level: 1, name: /^2 initiatives across/ }),
    ).toBeInTheDocument();

    const seg = screen.getByRole("group", { name: "Range" });
    expect(within(seg).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Week",
      "Month",
      "Quarter",
      "Year",
    ]);

    const bar = screen.getByRole("button", {
      name: "Creative vetting pipeline, Jul 1 to Sep 15, Active",
    });
    expect(bar).toBeInTheDocument();
  });

  // fails_when=a lane shows 0% for a Key Result nobody measured yet
  it("a lane says No baseline yet for an unmeasured Key Result, a percent otherwise", async () => {
    mockRoadmapData({
      ...ROADMAP_DATA,
      swimLanes: [
        ROADMAP_DATA.swimLanes[0],
        {
          ...ROADMAP_DATA.swimLanes[0],
          keyResult: makeKeyResult({ id: "kr-2", title: "Cut churn", baseline: null, currentValue: null, progressPercentage: "0" }),
        },
      ],
    });
    renderRoadmap();
    const measured = await waitFor(() => {
      const el = document.querySelector('[data-kr-lane="kr-1"]');
      if (!el) throw new Error("no lane");
      return el as HTMLElement;
    });
    expect(measured.textContent).toContain("40%");
    const unmeasured = document.querySelector('[data-kr-lane="kr-2"]') as HTMLElement;
    expect(unmeasured.textContent).toContain("No baseline yet");
    expect(unmeasured.textContent).not.toContain("0%");
  });

  it("Enter on a bar opens the context menu", async () => {
    renderRoadmap();

    const bar = await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    bar.focus();
    fireEvent.keyDown(bar, { key: "Enter" });

    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("Space on a bar opens the context menu", async () => {
    renderRoadmap();

    const bar = await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    bar.focus();
    fireEvent.keyDown(bar, { key: " " });

    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("empty: the sentence and Add initiative", async () => {
    mockRoadmapData({ swimLanes: [], undatedInitiatives: [], dependencies: [], topLevelPlans: [] });
    renderRoadmap();

    expect(await screen.findByText(/Nothing scheduled/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add initiative" })).toBeInTheDocument();
  });

  it("all lanes quiet: says so and Show inactive lanes reveals the board", async () => {
    // Acme on prod (2026-09-03): every initiative was last touched
    // in May, so every lane folded and the page said "Nothing scheduled" with
    // no way to unfold them (the toggle only rendered inside the board).
    const stale = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    mockRoadmapData({
      ...ROADMAP_DATA,
      swimLanes: ROADMAP_DATA.swimLanes.map((lane) => ({
        ...lane,
        initiatives: lane.initiatives.map((i) => ({ ...i, updatedAt: stale })),
      })),
    });
    renderRoadmap();

    expect(await screen.findByText(/Nothing here has moved in 30 days/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing scheduled/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show 1 inactive lane" }));

    expect(
      await screen.findByRole("button", { name: "Creative vetting pipeline, Jul 1 to Sep 15, Active" }),
    ).toBeInTheDocument();
  });

  it("undated initiatives lead when the board is empty", async () => {
    mockRoadmapData({
      swimLanes: [],
      undatedInitiatives: [makeInitiative({ id: "u1", title: "Seed data room" })],
      dependencies: [],
      topLevelPlans: [],
    });
    renderRoadmap();

    expect(await screen.findByText("Seed data room")).toBeInTheDocument();
    // The dated-lanes grid must not render at all when there are no lanes —
    // the undated list leads, it doesn't trail an empty board.
    expect(screen.queryByText("Key Result / Initiative")).not.toBeInTheDocument();
  });
});

/* ─── Keyboard move, resize and dependency ──────────────────────────── */

type Patch = { id: string; body: { startDate: string; endDate: string } };

function capturePatches(): Patch[] {
  const patches: Patch[] = [];
  server.use(
    http.patch(`/api/workspaces/${WS_ID}/initiatives/:id`, async ({ params, request }) => {
      patches.push({ id: params.id as string, body: (await request.json()) as Patch["body"] });
      return HttpResponse.json({ success: true, data: {} });
    }),
  );
  return patches;
}

const announcer = () => screen.getByTestId("roadmap-announcer");
const bar = (id: string) => screen.getByTestId(`roadmap-bar-${id}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The bar dates are date-only strings that are parsed (a day early west of
// UTC, natively) and serialized (a day early east of UTC). Run both zones.
describe.each([
  ["America/Los_Angeles", () => new Date("2026-07-01").getDate()],
  ["Asia/Amman", () => new Date(2026, 6, 1).getUTCDate()],
] as const)("Roadmap keyboard move and resize (%s)", (tz, control) => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = tz;
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("control: native dates shift a day in this zone", () => {
    expect(control()).toBe(30);
  });

  it("Right moves a bar one month in the month view and saves those dates", async () => {
    const patches = capturePatches();
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    fireEvent.keyDown(bar("init-1"), { key: "ArrowRight" });

    expect(announcer()).toHaveTextContent("Moved to Aug 1 to Oct 16");
    // The bar shows the new dates before the save goes out.
    expect(screen.getByTestId("roadmap-drag-date-badge")).toHaveTextContent(/Aug 1.*Oct 16/);
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ id: "init-1", body: { startDate: "2026-08-01", endDate: "2026-10-16" } });
  });

  it("Left moves a bar one week in the week view", async () => {
    const patches = capturePatches();
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    fireEvent.click(screen.getByRole("button", { name: "Week" }));

    fireEvent.keyDown(bar("init-1"), { key: "ArrowLeft" });

    expect(announcer()).toHaveTextContent("Moved to Jun 24 to Sep 8");
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ startDate: "2026-06-24", endDate: "2026-09-08" });
  });

  it("Shift resizes the end by one unit in each view", async () => {
    const patches = capturePatches();
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    fireEvent.keyDown(bar("init-1"), { key: "ArrowLeft", shiftKey: true });
    expect(announcer()).toHaveTextContent("Resized to Jul 1 to Aug 15");
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ startDate: "2026-07-01", endDate: "2026-08-15" });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    fireEvent.keyDown(bar("init-2"), { key: "ArrowRight", shiftKey: true });
    expect(announcer()).toHaveTextContent("Resized to Aug 1 to Oct 8");
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ id: "init-2", body: { startDate: "2026-08-01", endDate: "2026-10-08" } });
  });

  it("the end never passes the start", async () => {
    const patches = capturePatches();
    renderRoadmap();
    await screen.findByRole("button", { name: /Localize onboarding flow/ });

    for (let i = 0; i < 3; i++) fireEvent.keyDown(bar("init-2"), { key: "ArrowLeft", shiftKey: true });

    expect(announcer()).toHaveTextContent("Resized to Aug 1 to Aug 2");
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ startDate: "2026-08-01", endDate: "2026-08-02" });
  });
});

describe("Roadmap keyboard editing", () => {
  it("holding an arrow sends one request with the final dates", async () => {
    const patches = capturePatches();
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    // Key repeat: presses arrive tens of milliseconds apart.
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(bar("init-1"), { key: "ArrowRight" });
      await sleep(40);
    }

    await waitFor(() => expect(patches).toHaveLength(1));
    await sleep(700);
    expect(patches).toEqual([{ id: "init-1", body: { startDate: "2026-10-01", endDate: "2026-12-16" } }]);
  });

  it("the save shows its dates at once and a failure puts the bar back", async () => {
    let fail!: () => void;
    const held = new Promise<void>((r) => (fail = r));
    server.use(
      http.patch(`/api/workspaces/${WS_ID}/initiatives/:id`, async () => {
        await held;
        return HttpResponse.json({ success: false, error: "nope" }, { status: 500 });
      }),
    );
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    fireEvent.keyDown(bar("init-1"), { key: "ArrowRight" });

    // Optimistic: the saved dates are on the bar while the request is open.
    await waitFor(() => expect(bar("init-1")).toHaveAccessibleName(/Aug 1 to Oct 16/));
    expect(screen.queryByTestId("roadmap-drag-date-badge")).not.toBeInTheDocument();
    fail();
    await waitFor(() => expect(bar("init-1")).toHaveAccessibleName(/Jul 1 to Sep 15/));
  });

  // The pending timer outlives the page and saves through the mutation cache.
  it("leaving the page before the save delay still saves", async () => {
    const patches = capturePatches();
    const { unmount } = renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    fireEvent.keyDown(bar("init-1"), { key: "ArrowRight" });
    unmount();

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ startDate: "2026-08-01", endDate: "2026-10-16" });
  });

  it("a viewer's bar ignores the keys", async () => {
    const patches = capturePatches();
    const auth = authFixture();
    mockUseAuth.mockReturnValue({ ...auth, currentWorkspace: { ...auth.currentWorkspace, role: "viewer" } });
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });

    fireEvent.keyDown(bar("init-1"), { key: "ArrowRight" });
    fireEvent.keyDown(bar("init-1"), { key: "ArrowRight", shiftKey: true });

    await sleep(700);
    expect(patches).toEqual([]);
    expect(announcer()).toHaveTextContent("");
  });

  describe("Add a dependency", () => {
    type Post = { to: string; from: string };
    function capturePosts(): Post[] {
      const posts: Post[] = [];
      server.use(
        http.post(`/api/workspaces/${WS_ID}/initiatives/:id/dependencies`, async ({ params, request }) => {
          const { fromInitiativeId } = (await request.json()) as { fromInitiativeId: string };
          posts.push({ to: params.id as string, from: fromInitiativeId });
          return HttpResponse.json({
            success: true,
            data: { id: "dep-new", workspaceId: WS_ID, fromInitiativeId, toInitiativeId: params.id, createdAt: "2026-01-01T00:00:00Z" },
          });
        }),
      );
      return posts;
    }

    async function startLinkingFrom(id: string) {
      fireEvent.keyDown(bar(id), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Add a dependency" }));
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    }

    it("Enter on the next bar makes it the dependency", async () => {
      const posts = capturePosts();
      renderRoadmap();
      await screen.findByRole("button", { name: /Creative vetting pipeline/ });

      await startLinkingFrom("init-1");
      expect(announcer()).toHaveTextContent(
        "Choose the initiative Creative vetting pipeline depends on and press Enter. Escape cancels.",
      );
      fireEvent.keyDown(bar("init-2"), { key: "Enter" });

      await waitFor(() =>
        expect(announcer()).toHaveTextContent("Creative vetting pipeline now depends on Localize onboarding flow"),
      );
      expect(posts).toEqual([{ to: "init-1", from: "init-2" }]);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("Escape cancels, and Enter opens the menu again", async () => {
      const posts = capturePosts();
      renderRoadmap();
      await screen.findByRole("button", { name: /Creative vetting pipeline/ });

      await startLinkingFrom("init-1");
      fireEvent.keyDown(window, { key: "Escape" });
      expect(announcer()).toHaveTextContent("Dependency cancelled");

      fireEvent.keyDown(bar("init-2"), { key: "Enter" });
      expect(await screen.findByRole("menu")).toBeInTheDocument();
      expect(posts).toEqual([]);
    });

    it("a dependency on itself is refused", async () => {
      const posts = capturePosts();
      renderRoadmap();
      await screen.findByRole("button", { name: /Creative vetting pipeline/ });

      await startLinkingFrom("init-1");
      fireEvent.keyDown(bar("init-1"), { key: "Enter" });

      expect(announcer()).toHaveTextContent("An initiative cannot depend on itself.");
      await sleep(50);
      expect(posts).toEqual([]);
    });

    // Same direction as the edge it would add, so only the already-linked
    // check refuses it (the reverse pair is a cycle, refused by that check).
    it("a pair already linked is refused, as the picker refuses it", async () => {
      const posts = capturePosts();
      server.use(
        http.get(`/api/workspaces/${WS_ID}/initiative-dependencies`, () =>
          HttpResponse.json({
            success: true,
            data: [{ id: "d1", workspaceId: WS_ID, fromInitiativeId: "init-2", toInitiativeId: "init-1", createdAt: "2026-01-01T00:00:00Z" }],
          }),
        ),
      );
      renderRoadmap();
      await screen.findByRole("button", { name: /Creative vetting pipeline/ });

      await startLinkingFrom("init-1");
      fireEvent.keyDown(bar("init-2"), { key: "Enter" });

      expect(announcer()).toHaveTextContent(
        "Creative vetting pipeline cannot depend on Localize onboarding flow: they are already linked, or it would make a loop.",
      );
      await sleep(50);
      expect(posts).toEqual([]);
    });
  });
});

/* ─── Saved roadmap (Task 6) ────────────────────────────────────────── */

type RoadmapPatch = { name?: string; config?: RoadmapConfig };

function captureRoadmapPatches(): RoadmapPatch[] {
  const sent: RoadmapPatch[] = [];
  server.use(
    http.patch(`/api/workspaces/${WS_ID}/roadmaps/:id`, async ({ request }) => {
      const body = (await request.json()) as RoadmapPatch;
      sent.push(body);
      return HttpResponse.json({ success: true, data: savedRoadmap(body.config ?? {}, body.name ? { name: body.name } : {}) });
    }),
  );
  return sent;
}

const STALE = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

// Two Key Results, two teams: init-1 (Growth) and init-3 (Platform).
const TEAM_DATA: RoadmapData = {
  ...ROADMAP_DATA,
  swimLanes: [
    { ...ROADMAP_DATA.swimLanes[0], initiatives: [ROADMAP_DATA.swimLanes[0].initiatives[0]] },
    {
      keyResult: makeKeyResult({ id: "kr-2", title: "Cut churn" }),
      objectiveTitle: "Accelerate growth",
      objectiveId: "obj-2",
      planId: "plan-2",
      planName: "Q4 plan",
      initiatives: [
        makeInitiative({
          id: "init-3",
          title: "Migrate billing",
          teamId: "team-2",
          status: "blocked",
          startDate: "2026-08-01",
          endDate: "2026-11-01",
          keyResultIds: ["kr-2"],
        }),
      ],
    },
  ],
};

const label = (id: string) => screen.getByTestId(`roadmap-label-${id}`);

describe("Roadmap: the name (D1)", () => {
  it("sits small above the data sentence h1", async () => {
    renderRoadmap();
    const name = await screen.findByTestId("roadmap-name");
    expect(name).toHaveTextContent("All initiatives");
    expect(name.style.fontSize).toBe("var(--step-1)");
    expect(name.style.fontWeight).toBe("500");
    const h1 = screen.getByRole("heading", { level: 1, name: /^2 initiatives across/ });
    expect(name.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an editor clicks it, Enter saves the new name", async () => {
    const sent = captureRoadmapPatches();
    renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "All initiatives" }));
    const input = screen.getByLabelText("Roadmap name");
    fireEvent.change(input, { target: { value: "Growth bets" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(sent).toEqual([{ name: "Growth bets" }]));
    expect(await screen.findByRole("button", { name: "Growth bets" })).toBeInTheDocument();
  });

  it("blur saves, Esc cancels", async () => {
    const sent = captureRoadmapPatches();
    renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "All initiatives" }));
    let input = screen.getByLabelText("Roadmap name");
    fireEvent.change(input, { target: { value: "Not this" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("Roadmap name")).toBeNull();
    expect(screen.getByRole("button", { name: "All initiatives" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All initiatives" }));
    input = screen.getByLabelText("Roadmap name");
    fireEvent.change(input, { target: { value: "Blurred" } });
    fireEvent.blur(input);
    await waitFor(() => expect(sent).toEqual([{ name: "Blurred" }]));
  });

  it("an empty name says so and does not save", async () => {
    const sent = captureRoadmapPatches();
    renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "All initiatives" }));
    const input = screen.getByLabelText("Roadmap name");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByText("A roadmap needs a name.")).toBeInTheDocument();
    await sleep(50);
    expect(sent).toEqual([]);
  });

  it("?rename=1 opens the name with focus, then leaves the URL so Copy link and reload never carry it", async () => {
    function Search() {
      return <p data-testid="search">{useSearch()}</p>;
    }
    renderWithProviders(<><Roadmap /><Search /></>, { initialPath: "/roadmap/default?rename=1" });
    const input = await screen.findByLabelText("Roadmap name");
    expect(input).toHaveValue("All initiatives");
    expect(input).toHaveFocus();
    await waitFor(() => expect(screen.getByTestId("search")).toBeEmptyDOMElement());
    expect(screen.getByLabelText("Roadmap name")).toHaveFocus();
  });

  it("the name input stops at the 120 character limit", async () => {
    renderRoadmap("/roadmap/default?rename=1");
    expect(await screen.findByLabelText("Roadmap name")).toHaveAttribute("maxLength", "120");
  });

  it("a viewer sees the name as text", async () => {
    const auth = authFixture();
    mockUseAuth.mockReturnValue({ ...auth, currentWorkspace: { ...auth.currentWorkspace, role: "viewer" } });
    renderRoadmap("/roadmap/default?rename=1");
    expect(await screen.findByTestId("roadmap-name")).toHaveTextContent("All initiatives");
    expect(screen.queryByRole("button", { name: "All initiatives" })).toBeNull();
    expect(screen.queryByLabelText("Roadmap name")).toBeNull();
  });
});

describe("Roadmap: scope line (D3)", () => {
  const scope = () => screen.getByTestId("roadmap-scope-line");

  it("names a picked team and the count, never the default team", async () => {
    const auth = authFixture();
    mockUseAuth.mockReturnValue({ ...auth, activeTeamId: "team-1", workspaceTeams: TEAMS });
    const { unmount } = renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    expect(scope()).toHaveTextContent("Team: Growth");
    expect(scope()).toHaveTextContent("2 initiatives");
    unmount();

    mockUseAuth.mockReturnValue({ ...auth, activeTeamId: "team-co", workspaceTeams: TEAMS });
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    expect(scope()).not.toHaveTextContent("Team:");
  });

  it("a removed chip's X saves the config without that id", async () => {
    const sent = captureRoadmapPatches();
    mockSaved({ filters: { teamIds: ["team-1", "team-gone"] } }, { removed: { teamIds: ["team-gone"], ownerIds: [], planIds: [] } });
    renderRoadmap();
    const chip = await screen.findByTestId("roadmap-removed-chip");
    expect(chip).toHaveTextContent("Removed team");
    fireEvent.click(within(chip).getByRole("button", { name: "Take removed team out of the filters" }));

    expect(screen.queryByTestId("roadmap-removed-chip")).toBeNull();
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", {name: "Save for everyone"}));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    expect(sent[0].config?.filters).toEqual({ teamIds: ["team-1"] });
    await sleep(700);
    expect(sent).toHaveLength(1);
  });

  it("the legend sits under the scope line", async () => {
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    const legend = screen.getByRole("list", { name: "Colour key" });
    expect(scope().compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Roadmap: bars (D10, D11)", () => {
  it("default card: status stamp in the label and name, owner and progress shown, no Key Result line or swatch", async () => {
    renderRoadmap();
    const b = await screen.findByRole("button", { name: "Creative vetting pipeline, Jul 1 to Sep 15, Active" });
    const stamp = label("init-1").querySelector(".stamp");
    expect(stamp).toHaveTextContent("Active");
    expect(label("init-1")).toHaveTextContent("AS");
    expect(screen.getByTestId("roadmap-bar-progress-init-1")).toBeInTheDocument();
    expect(label("init-1")).not.toHaveTextContent("Grow qualified pipeline");
    expect(screen.queryByTestId("roadmap-team-swatch-init-1")).toBeNull();
    expect(b).toBeInTheDocument();
  });

  it("grouped by team in team colours: Key Result line, swatch, status fill, DRIFT, card switches off", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team", colorBy: "team", card: { owner: false, progress: false } });
    server.use(
      http.get(`/api/workspaces/${WS_ID}/drift-radar/findings`, () =>
        HttpResponse.json({ success: true, data: { items: [{ id: "f1", severity: "high", initiativeId: "init-1" }], count: 1 } }),
      ),
    );
    renderRoadmap();
    const b = await screen.findByRole("button", { name: "Creative vetting pipeline, Jul 1 to Sep 15, Active" });

    expect(label("init-1")).toHaveTextContent("Grow qualified pipeline");
    expect(label("init-3")).toHaveTextContent("Cut churn");
    expect(label("init-1")).toHaveTextContent("DRIFT");
    expect(label("init-1").querySelector(".stamp")).toHaveTextContent("Active");
    expect(screen.getByRole("button", { name: /Migrate billing, .*, Blocked/ })).toBeInTheDocument();
    expect(label("init-1")).not.toHaveTextContent("AS");
    expect(screen.queryByTestId("roadmap-bar-progress-init-1")).toBeNull();

    const swatch = screen.getByTestId("roadmap-team-swatch-init-1");
    expect(swatch.style.background).toBe("rgb(10, 20, 30)");
    expect(swatch.style.width).toBe("8px");
    const probe = document.createElement("div");
    probe.style.background = barPaletteFor("in_progress").bg;
    expect(b.style.background).toBe(probe.style.background);
  });
});

describe("Roadmap: a team with no colour", () => {
  // protects=team colour mode shows something for a colourless team; fails_when=no swatch on the bar or legend
  it("takes a palette colour by its place in the team list, on the bar and in the legend", async () => {
    const lanes = TEAM_DATA.swimLanes.map((l) => ({
      ...l,
      initiatives: l.initiatives.map((i) => (i.id === "init-3" ? { ...i, teamId: "team-co" } : i)),
    }));
    mockRoadmapData({ ...TEAM_DATA, swimLanes: lanes });
    mockSaved({ groupBy: "team", colorBy: "team" });
    renderRoadmap();
    await screen.findByRole("button", { name: /Migrate billing/ });
    // Company is third in TEAMS, so it takes the third palette colour.
    const probe = document.createElement("div");
    probe.style.background = TEAM_COLORS[2];
    expect(screen.getByTestId("roadmap-team-swatch-init-3").style.background).toBe(probe.style.background);
    const legend = screen.getByRole("list", { name: "Colour key" });
    const company = within(legend).getByText("Company").closest("li")!;
    expect((company.querySelector("[data-swatch]") as HTMLElement).style.background).toBe(probe.style.background);
  });
});

describe("Roadmap: group rows (D13)", () => {
  it("a team row reads <title> · <count> on a real collapse button with its swatch and tooltip", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team" });
    renderRoadmap();
    const head = await screen.findByRole("button", { name: "Growth · 1" });
    expect(head).toHaveAttribute("aria-expanded", "true");
    expect((head.querySelector("[data-swatch]") as HTMLElement).style.background).toBe("rgb(10, 20, 30)");
    expect(screen.getByRole("button", { name: "Platform · 1" })).toBeInTheDocument();

    fireEvent.focus(head);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Growth · 1");

    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("roadmap-bar-init-1")).toBeNull();
    expect(screen.getByTestId("roadmap-bar-init-3")).toBeInTheDocument();
  });

  it("same-named objectives carry their plan as the qualifier", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "objective" });
    renderRoadmap();
    expect(await screen.findByRole("button", { name: "Accelerate growth (Q3 plan) · 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accelerate growth (Q4 plan) · 1" })).toBeInTheDocument();
  });

  it("collapsed rows are remembered per roadmap and grouping", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team" });
    localStorage.removeItem("roadmap-collapsed:rm-1:team");
    const { unmount } = renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "Growth · 1" }));
    expect(JSON.parse(localStorage.getItem("roadmap-collapsed:rm-1:team") ?? "[]")).toEqual(["team-1"]);
    unmount();

    renderRoadmap();
    expect(await screen.findByRole("button", { name: "Growth · 1" })).toHaveAttribute("aria-expanded", "false");
    localStorage.removeItem("roadmap-collapsed:rm-1:team");
  });
});

describe("Roadmap: Copy link (D9)", () => {
  function stubClipboard(writeText: (s: string) => Promise<void>) {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  }

  it("copies the page URL and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderRoadmap();
    const btn = await screen.findByRole("button", { name: "Copy link" });
    expect(btn).toHaveClass("btn-line", "btn-sm");
    fireEvent.click(btn);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link copied. People in this workspace can open it."));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });

  it("a refused clipboard shows the URL selected in a read-only field", async () => {
    vi.mocked(toast.success).mockClear();
    stubClipboard(() => Promise.reject(new Error("denied")));
    renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    const input = (await screen.findByLabelText("Link to this roadmap")) as HTMLInputElement;
    expect(input.value).toBe(window.location.href);
    expect(input).toHaveAttribute("readonly");
    await waitFor(() => expect(input.selectionEnd).toBe(input.value.length));
    expect(input.selectionStart).toBe(0);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("Roadmap: dependency arrows follow rows (R2)", () => {
  it("grouped by team, arrow ends sit at their rows' offsets, and a collapsed row drops its end", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team" });
    renderRoadmap();
    const growth = await screen.findByRole("button", { name: "Growth · 1" });

    // Growth header 60, init-1 row; Platform header, init-3 row.
    await waitFor(() => expect(dep.props?.initiativePositions.get("init-1")?.topPx).toBe(60));
    expect(dep.props!.initiativePositions.get("init-3")?.topPx).toBe(180);
    expect(dep.props!.initiativeKrMap.get("init-1")).toBe("team-1");
    expect(dep.props!.initiativeKrMap.get("init-3")).toBe("team-2");

    fireEvent.click(growth);
    await waitFor(() => expect(dep.props!.collapsedLanes.has("team-1")).toBe(true));
    expect(dep.props!.initiativePositions.has("init-1")).toBe(false);
    expect(dep.props!.initiativePositions.get("init-3")?.topPx).toBe(120);
  });
});

describe("Roadmap: team rows wait for teams (R4)", () => {
  it("shows the skeleton until teams arrive, then team rows", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team" });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    server.use(
      http.get(`/api/workspaces/${WS_ID}/teams`, async () => {
        await held;
        return HttpResponse.json({ success: true, data: { teams: TEAMS } });
      }),
    );
    renderRoadmap();
    await sleep(100);
    expect(screen.getByTestId("roadmap-loading")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /team-1/ })).toBeNull();
    release();
    expect(await screen.findByRole("button", { name: "Growth · 1" })).toBeInTheDocument();
  });

  it("a failed teams load shows the load error, never raw ids", async () => {
    mockRoadmapData(TEAM_DATA);
    mockSaved({ groupBy: "team" });
    server.use(http.get(`/api/workspaces/${WS_ID}/teams`, () => HttpResponse.json({ success: false }, { status: 500 })));
    renderRoadmap();
    expect(await screen.findByText("The roadmap did not load.")).toBeInTheDocument();
    expect(screen.queryByText(/team-1/)).toBeNull();
  });
});

describe("Roadmap: config drives the page", () => {
  it("the tip strip has no presence line", async () => {
    renderRoadmap();
    await screen.findByTestId("roadmap-tip-strip");
    expect(screen.queryByText(/collaborator/)).toBeNull();
  });

  it("zoom starts at config.zoom; the seg changes it for the session only", async () => {
    const sent = captureRoadmapPatches();
    mockSaved({ zoom: "quarter" });
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    expect(screen.getByRole("button", { name: "Quarter" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(screen.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true");
    await sleep(700);
    expect(sent).toEqual([]);
  });

  it("showInactiveLanes opens quiet rows from the start", async () => {
    mockRoadmapData({
      ...ROADMAP_DATA,
      swimLanes: ROADMAP_DATA.swimLanes.map((l) => ({ ...l, initiatives: l.initiatives.map((i) => ({ ...i, updatedAt: STALE })) })),
    });
    mockSaved({ showInactiveLanes: true });
    renderRoadmap();
    expect(await screen.findByRole("button", { name: /Creative vetting pipeline, Jul 1/ })).toBeInTheDocument();
    expect(screen.queryByText(/Nothing here has moved/)).toBeNull();
  });

  it("inactive is judged on the initiatives left after filters", async () => {
    // The lane's only recent initiative is filtered out, so the row is quiet.
    mockRoadmapData({
      ...ROADMAP_DATA,
      swimLanes: [
        {
          ...ROADMAP_DATA.swimLanes[0],
          initiatives: [
            ROADMAP_DATA.swimLanes[0].initiatives[0],
            { ...ROADMAP_DATA.swimLanes[0].initiatives[1], updatedAt: STALE },
          ],
        },
      ],
    });
    mockSaved({ filters: { statuses: ["not_started"] } });
    renderRoadmap();
    expect(await screen.findByTestId("roadmap-scope-line")).toHaveTextContent("1 inactive row hidden");
    expect(screen.queryByTestId("roadmap-bar-init-2")).toBeNull();
  });

  it("status filtering comes from config; the old Filters popover is gone", async () => {
    mockSaved({ filters: { statuses: ["in_progress"] } });
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    expect(screen.queryByTestId("roadmap-bar-init-2")).toBeNull();
    expect(screen.queryByTestId("roadmap-filters-button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
  });
});

describe("Roadmap: states (D4)", () => {
  it("a missing roadmap says so and links back", async () => {
    server.use(
      http.get(`/api/workspaces/${WS_ID}/roadmaps/:id`, () => HttpResponse.json({ success: false, error: "Not found" }, { status: 404 })),
    );
    renderRoadmap("/roadmap/gone");
    expect(await screen.findByText("This roadmap is not here any more.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to roadmaps" })).toHaveAttribute("href", "/roadmap");
    expect(screen.queryByTestId("roadmap-gantt")).toBeNull();
  });

  it("a roadmap data error shows the alert with Try again, never the empty state", async () => {
    server.use(
      http.get(`/api/workspaces/${WS_ID}/initiatives/roadmap-data`, () => HttpResponse.json({ success: false }, { status: 500 })),
    );
    renderRoadmap();
    const alert = (await screen.findByText("The roadmap did not load.")).closest(".alert-drift");
    expect(alert).not.toBeNull();
    expect(screen.queryByText(/Nothing scheduled/)).toBeNull();

    mockRoadmapData();
    fireEvent.click(within(alert as HTMLElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Creative vetting pipeline/ })).toBeInTheDocument();
  });

  it("filters hiding everything offer Clear filters, which saves empty filters", async () => {
    const sent = captureRoadmapPatches();
    mockSaved({ filters: { statuses: ["completed"] } });
    renderRoadmap();
    expect(await screen.findByText("No initiatives match these filters.")).toBeInTheDocument();
    expect(screen.queryByText(/team switcher/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(await screen.findByRole("button", { name: /Creative vetting pipeline/ })).toBeInTheDocument();
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", {name: "Save for everyone"}));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    expect(sent[0].config).toEqual({ ...BASE_CONFIG, filters: {} });
  });

  it("names the team switcher when it is set, and a viewer gets no Clear filters", async () => {
    const auth = authFixture();
    mockUseAuth.mockReturnValue({
      ...auth,
      activeTeamId: "team-1",
      workspaceTeams: TEAMS,
      currentWorkspace: { ...auth.currentWorkspace, role: "viewer" },
    });
    mockSaved({ filters: { statuses: ["completed"] } });
    renderRoadmap();
    expect(await screen.findByText(/No initiatives match these filters\./)).toBeInTheDocument();
    expect(screen.getByText(/The team switcher is set to Growth\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("a drift findings error keeps the timeline and says drift tags could not load", async () => {
    server.use(
      http.get(`/api/workspaces/${WS_ID}/drift-radar/findings`, () => HttpResponse.json({ success: false }, { status: 500 })),
    );
    renderRoadmap();
    expect(await screen.findByText("Drift tags could not load.")).toHaveClass("caption");
    expect(screen.getByRole("button", { name: /Creative vetting pipeline/ })).toBeInTheDocument();
  });
});

describe("Roadmap: Configure (Task 7)", () => {
  const configure = () => screen.getByRole("button", { name: "Configure" });

  it("opens the panel beside the timeline; Esc closes it and focus returns to Configure", async () => {
    server.use(http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })));
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    expect(configure()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(configure());
    expect(configure()).toHaveAttribute("aria-expanded", "true");
    const aside = screen.getByRole("complementary", { name: "Configure" });
    expect(aside.parentElement).toContainElement(screen.getByTestId("roadmap-gantt"));
    expect(screen.getByRole("heading", { name: "Configure" })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("heading", { name: "Configure" }), { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Configure" })).toBeNull();
    expect(configure()).toHaveAttribute("aria-expanded", "false");
    expect(configure()).toHaveFocus();
  });

  it("preserves the preview on a conflict and reloads without another write", async () => {
    let writes = 0;
    server.use(
      http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })),
      http.patch(`/api/workspaces/${WS_ID}/roadmaps/:id`, () => {
        writes++;
        return HttpResponse.json({ error: "Changed" }, { status: 409 });
      }),
    );
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    fireEvent.click(configure());
    const zoom = () => within(screen.getByRole("group", { name: "DEFAULT ZOOM" }));
    fireEvent.click(zoom().getByRole("button", { name: "Year" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for everyone" }));
    const reload = await screen.findByRole("button", { name: "Discard my edits and reload" }, { timeout: 2400 });
    expect(zoom().getByRole("button", { name: "Year" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(reload);
    await waitFor(() => expect(zoom().getByRole("button", { name: "Month" })).toHaveAttribute("aria-pressed", "true"));
    expect(writes).toBe(1);
  });

  it("a panel change previews immediately and saves only on request", async () => {
    const sent = captureRoadmapPatches();
    server.use(
      http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })),
    );
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    fireEvent.click(configure());
    fireEvent.click(within(screen.getByRole("group", { name: "DEFAULT ZOOM" })).getByRole("button", { name: "Year" }));
    expect(within(screen.getByRole("group", { name: "Range" })).getByRole("button", { name: "Year" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Save for everyone" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    expect(sent[0].config).toEqual({ ...BASE_CONFIG, zoom: "year" });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  // fails_when=a failed save is silent while the panel is closed
  it("a failed save shows Not saved and Try again by Configure with the panel closed; Try again resends", async () => {
    const sent: RoadmapPatch[] = [];
    let fail = true;
    server.use(
      http.patch(`/api/workspaces/${WS_ID}/roadmaps/:id`, async ({ request }) => {
        const body = (await request.json()) as RoadmapPatch;
        sent.push(body);
        if (fail) return HttpResponse.json({ success: false, error: "nope" }, { status: 500 });
        return HttpResponse.json({ success: true, data: savedRoadmap(body.config ?? {}) });
      }),
    );
    mockSaved({ filters: { teamIds: ["team-1", "team-gone"] } }, { removed: { teamIds: ["team-gone"], ownerIds: [], planIds: [] } });
    renderRoadmap();
    const chip = await screen.findByTestId("roadmap-removed-chip");
    fireEvent.click(within(chip).getByRole("button", { name: "Take removed team out of the filters" }));

    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", {name: "Save for everyone"}));
    const status = await screen.findByTestId("roadmap-save-error", {}, { timeout: 2000 });
    expect(status).toHaveTextContent("Not saved");
    expect(configure()).toHaveAttribute("aria-expanded", "false");
    expect(configure().parentElement).toContainElement(status);

    fail = false;
    fireEvent.click(within(status).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].config?.filters).toEqual({ teamIds: ["team-1"] });
    await waitFor(() => expect(screen.queryByTestId("roadmap-save-error")).toBeNull());
  });

  // fails_when=the dependency toggle sits in the tip strip, hidden below 768px
  it("Show all dependencies sits in the header actions row, outside the tip strip", async () => {
    renderRoadmap();
    await screen.findByTestId("roadmap-tip-strip");
    const toggle = screen.getByRole("switch", { name: "Show all dependencies" });
    expect(screen.getByTestId("roadmap-tip-strip")).not.toContainElement(toggle);
    expect(configure().parentElement).toContainElement(toggle);
  });

  // fails_when=the page's Range choice hides a DEFAULT ZOOM change made in the panel
  it("after the page Range is set, the panel's DEFAULT ZOOM still moves the screen", async () => {
    captureRoadmapPatches();
    server.use(http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })));
    renderRoadmap();
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    const range = () => screen.getByRole("group", { name: "Range" });
    fireEvent.click(within(range()).getByRole("button", { name: "Week" }));
    fireEvent.click(configure());
    fireEvent.click(within(screen.getByRole("group", { name: "DEFAULT ZOOM" })).getByRole("button", { name: "Year" }));
    expect(within(range()).getByRole("button", { name: "Year" })).toHaveAttribute("aria-pressed", "true");
  });

  // fails_when=the page's inactive toggle hides an INACTIVE ROWS change made in the panel
  it("after the page shows inactive rows, the panel's INACTIVE ROWS switch still moves the screen", async () => {
    captureRoadmapPatches();
    server.use(http.get(`/api/workspaces/${WS_ID}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })));
    mockRoadmapData({
      ...ROADMAP_DATA,
      swimLanes: ROADMAP_DATA.swimLanes.map((l) => ({ ...l, initiatives: l.initiatives.map((i) => ({ ...i, updatedAt: STALE })) })),
    });
    renderRoadmap();
    fireEvent.click(await screen.findByRole("button", { name: "Show 1 inactive lane" }));
    expect(await screen.findByRole("button", { name: /Creative vetting pipeline, Jul 1/ })).toBeInTheDocument();

    fireEvent.click(configure());
    const inactive = () => screen.getByRole("switch", { name: "Show rows with no activity in 30 days" });
    fireEvent.click(inactive());
    expect(inactive()).toBeChecked();
    fireEvent.click(inactive());
    expect(inactive()).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /Creative vetting pipeline, Jul 1/ })).toBeNull();
  });

  // fails_when=local state carries from one roadmap to the next
  it("navigating from /roadmap/a to /roadmap/b starts B at B's config.zoom", async () => {
    server.use(
      http.get(`/api/workspaces/${WS_ID}/roadmaps/:id`, ({ params }) =>
        HttpResponse.json({
          success: true,
          data: savedRoadmap({ zoom: params.id === "a" ? "quarter" : "year" }, { id: String(params.id), name: `Roadmap ${params.id}` }),
        }),
      ),
    );
    const Go = () => {
      const [, setLocation] = useLocation();
      return <button type="button" onClick={() => setLocation("/roadmap/b")}>go to b</button>;
    };
    renderWithProviders(<><Roadmap /><Go /></>, { initialPath: "/roadmap/a" });
    await screen.findByRole("button", { name: /Creative vetting pipeline/ });
    const range = () => screen.getByRole("group", { name: "Range" });
    expect(within(range()).getByRole("button", { name: "Quarter" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(range()).getByRole("button", { name: "Week" }));

    fireEvent.click(screen.getByRole("button", { name: "go to b" }));
    expect(await screen.findByText("Roadmap b", { selector: "[data-testid=roadmap-name]" })).toBeInTheDocument();
    expect(within(range()).getByRole("button", { name: "Year" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Roadmap: board views", () => {
  const lane = ROADMAP_DATA.swimLanes[0];
  const withInitiatives = (initiatives: Initiative[]): RoadmapData => ({ ...ROADMAP_DATA, swimLanes: [{ ...lane, initiatives }] });
  const card = (id: string, status: Initiative["status"], startDate = "2026-07-01", endDate = "2026-09-15") =>
    makeInitiative({ id, title: `Work ${id}`, status, startDate, endDate, keyResultIds: ["kr-1"] });
  const columnNames = () => screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"));

  // fails_when=a board roadmap still draws the timeline, its zoom or its tip strip
  it("a kanban roadmap shows the board, not the timeline or zoom", async () => {
    mockSaved({}, { viewType: "kanban" });
    renderRoadmap();
    expect(await screen.findByRole("heading", { level: 1, name: "2 initiatives." })).toBeInTheDocument();
    expect(columnNames()).toEqual(expect.arrayContaining(["Planned, 1 initiative", "Active, 1 initiative"]));
    expect(screen.queryByRole("button", { name: "Week" })).toBeNull();
    expect(screen.queryByTestId("roadmap-gantt")).toBeNull();
    expect(screen.queryByTestId("roadmap-tip-strip")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Show all dependencies" })).toBeNull();
    expect(screen.getByText("Kanban", { selector: ".eyebrow" })).toBeInTheDocument();
    expect(screen.getByTestId("roadmap-scope-line")).toHaveTextContent(/^2 initiatives$/);
  });

  it("while the saved roadmap is pending, no Week toggle and no skeleton of either shape", async () => {
    server.use(http.get(`/api/workspaces/${WS_ID}/roadmaps/:id`, () => new Promise<never>(() => {})));
    renderRoadmap();
    // Let the other queries settle; the saved roadmap never answers.
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole("button", { name: "Week" })).toBeNull();
    expect(screen.queryByTestId("roadmap-loading")).toBeNull();
    expect(screen.queryByTestId("board-loading")).toBeNull();
  });

  it("the board headline does not count hidden cancelled work", async () => {
    mockSaved({}, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([card("a", "in_progress"), card("b", "not_started"), card("c", "cancelled")]));
    renderRoadmap();
    expect(await screen.findByRole("heading", { level: 1, name: "2 initiatives." })).toBeInTheDocument();
  });

  // fails_when=the timeline's inactive rule folds board cards away
  it("a board whose work had no activity in 30 days still shows its cards", async () => {
    mockSaved({ showInactiveLanes: false }, { viewType: "kanban" });
    mockRoadmapData(withInitiatives(lane.initiatives.map((i) => ({ ...i, updatedAt: STALE }))));
    renderRoadmap();
    expect(await screen.findByRole("heading", { level: 1, name: "2 initiatives." })).toBeInTheDocument();
    expect(screen.getByText("Creative vetting pipeline")).toBeInTheDocument();
    expect(screen.queryByText("Nothing here has moved in 30 days.")).toBeNull();
    expect(screen.getByTestId("roadmap-scope-line")).not.toHaveTextContent("inactive");
  });

  it("the kanban headline names blocked work", async () => {
    mockSaved({}, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([card("a", "in_progress"), card("b", "blocked"), card("c", "not_started")]));
    renderRoadmap();
    expect(await screen.findByRole("heading", { level: 1, name: "3 initiatives, 1 blocked." })).toBeInTheDocument();
  });

  it("the now next later headline counts columns and overdue work", async () => {
    const today = todayLocal();
    mockSaved({}, { viewType: "now_next_later" });
    mockRoadmapData(
      withInitiatives([
        card("late", "in_progress", addDays(today, -30), addDays(today, -1)),
        card("soon", "not_started", addDays(today, 10), addDays(today, 40)),
      ]),
    );
    renderRoadmap();
    expect(await screen.findByRole("heading", { level: 1, name: "1 now, 1 next, 0 later. 1 overdue." })).toBeInTheDocument();
    expect(screen.getByText("By start date", { selector: ".eyebrow" })).toBeInTheDocument();
  });

  it("a board names hidden finished work and Show them adds it", async () => {
    const sent = captureRoadmapPatches();
    mockSaved({}, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([card("a", "in_progress"), card("c", "cancelled")]));
    renderRoadmap();
    const line = await screen.findByText(/1 completed or cancelled hidden\./);
    expect(screen.getByTestId("roadmap-scope-line")).toContainElement(line);
    const show = screen.getByRole("button", { name: "Show them" });
    expect(screen.getByTestId("roadmap-scope-line")).toContainElement(show);
    expect(screen.getByTestId("board-column-in_progress")).toBeInTheDocument();
    expect(show).toHaveClass("btn", "btn-line", "btn-sm");
    fireEvent.click(show);
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", {name: "Save for everyone"}));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    expect(sent[0].config?.filters.statuses).toEqual(["not_started", "in_progress", "blocked", "completed", "cancelled"]);
  });

  // fails_when=the team legend names a team whose only cards the board hides
  it("a board's team legend names only the teams of the cards it shows", async () => {
    mockSaved({ colorBy: "team" }, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([{ ...card("a", "in_progress"), teamId: "team-1" }, { ...card("c", "cancelled"), teamId: "team-2" }]));
    renderRoadmap();
    const legend = await screen.findByRole("list", { name: "Colour key" });
    expect(await within(legend).findByText("Growth")).toBeInTheDocument();
    expect(within(legend).queryByText("Platform")).toBeNull();
  });

  it("a viewer sees the hidden finished line with no Show them", async () => {
    const auth = authFixture();
    mockUseAuth.mockReturnValue({ ...auth, currentWorkspace: { ...auth.currentWorkspace, role: "viewer" } });
    mockSaved({}, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([card("a", "in_progress"), card("c", "cancelled")]));
    renderRoadmap();
    expect(await screen.findByText(/1 completed or cancelled hidden\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show them" })).toBeNull();
  });

  it("a board whose work is all finished says so", async () => {
    mockSaved({}, { viewType: "now_next_later" });
    mockRoadmapData(withInitiatives([card("a", "completed"), card("b", "completed")]));
    renderRoadmap();
    expect(await screen.findByText("Everything on this roadmap is completed or cancelled.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing scheduled.")).toBeNull();
    expect(screen.queryByTestId("board-column-now")).toBeNull();
    const scope = screen.getByTestId("roadmap-scope-line");
    const [show] = screen.getAllByRole("button", { name: "Show them" });
    expect(screen.getAllByRole("button", { name: "Show them" })).toHaveLength(1);
    expect(scope).not.toContainElement(show);
    expect(show.closest(".card")).toHaveTextContent("Everything on this roadmap is completed or cancelled.2 completed or cancelled hidden.");
    expect(scope).not.toHaveTextContent("hidden");
  });

  it("a board with no initiatives says Nothing scheduled.", async () => {
    mockSaved({}, { viewType: "kanban" });
    mockRoadmapData(withInitiatives([]));
    renderRoadmap();
    expect(await screen.findByText("Nothing scheduled.")).toBeInTheDocument();
  });

  it("a board shows the board loading state, not the timeline one", async () => {
    mockSaved({}, { viewType: "now_next_later" });
    server.use(http.get(`/api/workspaces/${WS_ID}/initiatives/roadmap-data`, () => new Promise<Response>(() => {})));
    renderRoadmap();
    // The saved roadmap lands after a neutral first frame, so wait for the view's own column count.
    await waitFor(() => expect(screen.getAllByTestId("board-loading-column")).toHaveLength(3));
    expect(screen.queryByTestId("roadmap-loading")).toBeNull();
  });

  it("a board draws no status legend", async () => {
    mockSaved({}, { viewType: "kanban" });
    renderRoadmap();
    await screen.findByRole("heading", { level: 1, name: "2 initiatives." });
    expect(screen.queryByRole("list", { name: "Colour key" })).toBeNull();
  });

  it("a board coloured by team keeps the team legend from its cards", async () => {
    mockSaved({ colorBy: "team" }, { viewType: "kanban" });
    renderRoadmap();
    const legend = await screen.findByRole("list", { name: "Colour key" });
    await waitFor(() => expect(within(legend).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["Growth"]));
  });
});
