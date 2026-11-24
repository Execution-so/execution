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
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import type { Initiative, KeyResult, RoadmapData } from "@/hooks/use-api";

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

const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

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

function renderRoadmap() {
  return renderWithProviders(<Roadmap />);
}

beforeEach(() => {
  mockUseAuth.mockReset();
  mockUseAuth.mockReturnValue(authFixture());
  mockAncillary();
  mockRoadmapData();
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
