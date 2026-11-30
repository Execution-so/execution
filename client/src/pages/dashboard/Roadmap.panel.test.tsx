/**
 * The roadmap page wires the initiative side panel (Task 5; DS4, DS6, DS8,
 * DS9, DS13, DS15; rulings P1, P2, P7, P8). Bars, cards, the row "+" and the
 * empty state open the panel in place of a navigation, and ?initiative= keeps
 * the open initiative in the URL with a history replace.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, useLocation, useSearch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { render, screen, within, fireEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import type { Initiative, KeyResult, RoadmapData } from "@/hooks/use-api";
import { parseRoadmapConfig, type RoadmapConfig, type SavedRoadmap } from "@shared/roadmaps";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { setViewportWidth } from "@/test/viewport";

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
  useTopbarSlotFilled: () => false,
  TopbarSlotProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/roadmap/RoadmapDependencyLayer", () => ({ RoadmapDependencyLayer: () => null }));
vi.mock("@/hooks/use-resize-observer", () => ({
  useResizeObserver: () => [{ current: null }, { width: 1200, height: 600 }],
}));
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { ...actual.toast, success: vi.fn(), error: vi.fn(), message: vi.fn() }) };
});
const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", () => ({ useAuth: () => mockUseAuth() }));

import { toast } from "sonner";
import Roadmap from "./Roadmap";

const toastMock = toast as unknown as Mock & { success: Mock; error: Mock };
const copy = roadmapCopy.panel;
const WS = "w1";
const BASE = `/api/workspaces/${WS}`;

/* ─── Fixtures ──────────────────────────────────────────────────────── */

function makeInitiative(over: Partial<Initiative> & { id: string; title: string }): Initiative {
  return {
    workspaceId: WS,
    teamId: "team-1",
    description: null,
    ownerId: "u-1",
    status: "not_started",
    startDate: null,
    endDate: null,
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: new Date().toISOString(),
    ownerName: null,
    ownerAvatarUrl: null,
    assignees: [],
    // Like roadmap-data: lane initiatives carry no keyResultIds (only the list endpoint fills them).
    ...over,
  };
}

const KR = {
  objectiveId: "obj-1",
  description: null,
  ownerId: "u-1",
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
  id: "kr-1",
  title: "Grow qualified pipeline",
} as KeyResult;

const INIT_1 = makeInitiative({ id: "init-1", title: "Creative vetting pipeline", status: "in_progress", startDate: "2026-07-01", endDate: "2026-09-15" });
const INIT_2 = makeInitiative({ id: "init-2", title: "Localize onboarding flow", startDate: "2026-08-01", endDate: "2026-10-01" });
// Kanban hides cancelled cards by default (DEFAULT_KANBAN).
const DONE = makeInitiative({ id: "init-3", title: "Old launch", status: "cancelled", startDate: "2026-05-01", endDate: "2026-06-01" });
const OFF_ROADMAP = makeInitiative({ id: "init-9", title: "Somewhere else", startDate: "2026-05-01", endDate: "2026-06-01" });

function data(initiatives: Initiative[] = [INIT_1, INIT_2]): RoadmapData {
  return {
    swimLanes: initiatives.length
      ? [{ keyResult: KR, objectiveTitle: "Accelerate growth", objectiveId: "obj-1", planId: "plan-1", planName: "Q3 plan", initiatives }]
      : [],
    undatedInitiatives: [],
    dependencies: [],
    topLevelPlans: [],
  };
}

let roadmapData: RoadmapData;
let roadmapDataStatus: number;
let detail: Record<string, Initiative>;
let patches: { id: string; body: Record<string, unknown> }[];
let holdPatch: Promise<void> | null;
/** Answer an Undo (a body with expected) 409, as the server does when the row changed since the move. */
let conflict: boolean;
let failPatch: boolean;
let posted: Initiative | null;

function savedRoadmap(config: Partial<RoadmapConfig> = {}, extra: Partial<SavedRoadmap> = {}): SavedRoadmap {
  return {
    id: "rm-1",
    name: "All initiatives",
    viewType: "timeline",
    config: { ...parseRoadmapConfig({}), ...config },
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
  server.use(http.get(`${BASE}/roadmaps/:id`, () => HttpResponse.json({ success: true, data: savedRoadmap(config, extra) })));
}

function mockApi() {
  server.use(
    http.get(`${BASE}/drift-radar/findings`, () => HttpResponse.json({ success: true, data: { items: [], count: 0 } })),
    http.get(`${BASE}/initiative-dependencies`, () => HttpResponse.json({ success: true, data: [] })),
    http.get("/api/users/me/preferences", () => HttpResponse.json({ success: true, data: {} })),
    http.get(`${BASE}/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [{ id: "team-1", name: "Growth", color: null, isDefault: false }, { id: "team-2", name: "Platform", color: null, isDefault: false }] } }),
    ),
    http.get(`${BASE}/me/teams`, () => HttpResponse.json({ success: true, data: { teams: [] } })),
    http.get(`${BASE}/members`, () =>
      HttpResponse.json({ success: true, data: { members: [{ userId: "u-1", fullName: "Alice Smith", email: "a@example.com", avatarUrl: null, role: "owner" }] } }),
    ),
    http.get(`${BASE}/plans`, () => HttpResponse.json({ success: true, data: { plans: [] } })),
    http.get(`${BASE}/initiatives/:id`, ({ params }) => {
      const id = params.id as string;
      if (id === "roadmap-data" || id === "key-results") return undefined;
      const row = detail[id];
      if (!row) return HttpResponse.json({ success: false, error: "Initiative not found" }, { status: 404 });
      return HttpResponse.json({
        success: true,
        data: {
          initiative: row,
          keyResultIds: ["kr-1"],
          kr: { id: "kr-1", title: KR.title, status: "on_track", currentValue: "40", baseline: "0", target: "100", unit: null, progressPercent: 40 },
          owner: { id: "u-1", fullName: "Alice Smith", avatarUrl: null },
          tags: [],
          comments: [],
          assignees: [],
        },
      });
    }),
    http.get(`${BASE}/initiatives/key-results`, () =>
      HttpResponse.json({
        success: true,
        data: { keyResults: [{ id: "kr-1", title: KR.title, objectiveId: "obj-1", objectiveTitle: "Accelerate growth", planId: "plan-1", planName: "Q3 plan" }] },
      }),
    ),
    http.get(`${BASE}/initiatives/roadmap-data`, () =>
      roadmapDataStatus === 200 ? HttpResponse.json({ success: true, data: roadmapData }) : HttpResponse.json({ success: false }, { status: roadmapDataStatus }),
    ),
    http.patch(`${BASE}/initiatives/:id`, async ({ params, request }) => {
      const id = params.id as string;
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ id, body });
      if (holdPatch) await holdPatch;
      if (conflict && body.expected) return HttpResponse.json({ success: false, error: "changed" }, { status: 409 });
      if (failPatch) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      detail[id] = { ...detail[id], ...(body as Partial<Initiative>) };
      return HttpResponse.json({ success: true, data: { initiative: detail[id] } });
    }),
    http.post(`${BASE}/initiatives`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const row = { ...posted!, title: body.title as string, startDate: body.startDate as string, endDate: body.endDate as string };
      detail[row.id] = row;
      return HttpResponse.json({ success: true, data: { initiative: row } }, { status: 201 });
    }),
  );
}

function auth(role = "owner", activeTeamId: string | null = null) {
  return {
    user: { id: "u-1", fullName: "Alice Smith", email: "a@example.com" },
    currentWorkspace: { id: WS, name: "Acme", slug: "acme", avatarUrl: null, plan: "pro_plus", role, subscriptionTier: "pro_plus" },
    workspaces: [],
    activeTeamId,
    workspaceTeams: [],
    myTeams: [],
    accessToken: "tok",
    isLoading: false,
    isAuthenticated: true,
  };
}

function renderPage(path = "/roadmap/default") {
  const loc = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  function Url() {
    const [location] = useLocation();
    const search = useSearch();
    return <p data-testid="url">{search ? `${location}?${search}` : location}</p>;
  }
  render(
    <QueryClientProvider client={client}>
      <Router hook={loc.hook}>
        <Roadmap />
        <Url />
      </Router>
    </QueryClientProvider>,
  );
  return loc;
}

const url = () => screen.getByTestId("url").textContent;
const bar = (id: string) => screen.getByTestId(`roadmap-bar-${id}`);
const panel = (name: string | RegExp) => screen.findByRole("complementary", { name });
const noPanel = () => screen.queryByRole("complementary", { name: /Creative|Localize|New initiative|Initiative/ });
const plus = () => screen.getByRole("button", { name: copy.addToRow(KR.title) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A plain left click on the bar: pointer down and up in place (the bar's click path). */
function clickBar(id: string) {
  fireEvent.pointerDown(bar(id), { button: 0, clientX: 400, clientY: 100 });
  fireEvent.pointerUp(bar(id), { button: 0, clientX: 400, clientY: 100 });
}

beforeEach(() => {
  mockUseAuth.mockReset();
  // Folded rows are remembered per roadmap (useCollapsedRows); each test starts unfolded.
  localStorage.clear();
  mockUseAuth.mockReturnValue(auth());
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  roadmapData = data();
  roadmapDataStatus = 200;
  detail = { "init-1": INIT_1, "init-2": INIT_2, "init-3": DONE, "init-9": OFF_ROADMAP };
  patches = [];
  holdPatch = null;
  conflict = false;
  failPatch = false;
  posted = null;
  mockApi();
  mockSaved();
  setViewportWidth(1440);
});

/* ─── Opening ───────────────────────────────────────────────────────── */

describe("Roadmap panel: opening", () => {
  it("a bar click opens the panel on that initiative and replaces ?initiative=, with no navigation", async () => {
    const loc = renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    clickBar("init-1");
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
    await waitFor(() => expect(url()).toBe("/roadmap/default?initiative=init-1"));
    expect(loc.history).toEqual(["/roadmap/default?initiative=init-1"]);
  });

  it("the context menu's Open detail opens the panel; Edit… still opens the edit dialog", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.contextMenu(bar("init-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open detail" }));
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
    expect(url()).toBe("/roadmap/default?initiative=init-1");

    fireEvent.contextMenu(bar("init-2"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    expect(await screen.findByRole("dialog", { name: "Edit initiative" })).toBeInTheDocument();
  });

  // protects=R4
  it("Enter on a focused bar opens the context menu, not the panel, and leaves the URL", async () => {
    const loc = renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    bar("init-1").focus();
    fireEvent.keyDown(bar("init-1"), { key: "Enter" });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await sleep(20);
    expect(noPanel()).toBeNull();
    expect(loc.history).toEqual(["/roadmap/default"]);
  });

  it("opening the panel closes Configure and opening Configure closes the panel", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    const configure = () => screen.getByRole("button", { name: "Configure" });
    fireEvent.click(configure());
    expect(await panel("Configure")).toBeInTheDocument();

    clickBar("init-1");
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Configure" })).toBeNull();
    expect(configure()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(configure());
    expect(await panel("Configure")).toBeInTheDocument();
    expect(noPanel()).toBeNull();
    await waitFor(() => expect(url()).toBe("/roadmap/default"));
  });

  // protects=DS9
  it("the open bar has aria-current and loses it on close; focus returns to it", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    expect(bar("init-1")).not.toHaveAttribute("aria-current");
    clickBar("init-1");
    const aside = await panel("Creative vetting pipeline");
    expect(bar("init-1")).toHaveAttribute("aria-current", "true");
    expect(bar("init-2")).not.toHaveAttribute("aria-current");
    fireEvent.click(within(aside).getByRole("button", { name: copy.close }));
    await waitFor(() => expect(noPanel()).toBeNull());
    expect(bar("init-1")).not.toHaveAttribute("aria-current");
    await waitFor(() => expect(bar("init-1")).toHaveFocus());
    expect(url()).toBe("/roadmap/default");
  });

  // protects=DS15
  it("after a close whose bar is gone, focus lands on the row's +", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    clickBar("init-1");
    const aside = await panel("Creative vetting pipeline");
    // Folding the row takes the bar out of the DOM.
    fireEvent.click(screen.getByRole("button", { name: KR.title, expanded: true }));
    expect(screen.queryByTestId("roadmap-bar-init-1")).toBeNull();
    fireEvent.click(within(aside).getByRole("button", { name: copy.close }));
    await waitFor(() => expect(plus()).toHaveFocus());
  });

  it("after a close with no bar and no row, focus lands on the h1", async () => {
    renderPage("/roadmap/default?initiative=init-9");
    const aside = await panel("Somewhere else");
    fireEvent.click(within(aside).getByRole("button", { name: copy.close }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
});

/* ─── The URL ───────────────────────────────────────────────────────── */

describe("Roadmap panel: ?initiative=", () => {
  it("loading the URL opens the initiative, also when the filters hide it, with Edit filters", async () => {
    mockSaved({ filters: { statuses: ["blocked"] } });
    renderPage("/roadmap/default?initiative=init-1");
    const aside = await panel("Creative vetting pipeline");
    expect(await within(aside).findByText(copy.hiddenNote)).toBeInTheDocument();
    fireEvent.click(within(aside).getByRole("button", { name: copy.editFilters }));
    expect(await panel("Configure")).toBeInTheDocument();
  });

  it("a shown initiative has no hidden note", async () => {
    renderPage("/roadmap/default?initiative=init-1");
    const aside = await panel("Creative vetting pipeline");
    await screen.findByTestId("roadmap-bar-init-1");
    expect(within(aside).queryByText(copy.hiddenNote)).toBeNull();
  });

  it("?rename=1&initiative= keeps both behaviours and clears each on its own", async () => {
    renderPage("/roadmap/default?rename=1&initiative=init-1");
    expect(await screen.findByLabelText("Roadmap name")).toHaveValue("All initiatives");
    const aside = await panel("Creative vetting pipeline");
    await waitFor(() => expect(url()).toBe("/roadmap/default?initiative=init-1"));
    fireEvent.click(within(aside).getByRole("button", { name: copy.close }));
    await waitFor(() => expect(url()).toBe("/roadmap/default"));
  });

  // protects=Review Focus 3
  it("a 404 closes the panel, drops the param and says so", async () => {
    renderPage("/roadmap/default?initiative=gone-1");
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(copy.gone));
    expect(noPanel()).toBeNull();
    await waitFor(() => expect(url()).toBe("/roadmap/default"));
  });

  // protects=E4
  it("on Kanban, a finished card the board hides shows the hidden note", async () => {
    roadmapData = data([INIT_1, INIT_2, DONE]);
    mockSaved({}, { viewType: "kanban" });
    renderPage("/roadmap/default?initiative=init-3");
    const aside = await panel("Old launch");
    expect(await within(aside).findByText(copy.hiddenNote)).toBeInTheDocument();
  });

  it("a plain card click on a board opens the panel", async () => {
    mockSaved({}, { viewType: "kanban" });
    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: "Localize onboarding flow" }));
    expect(await panel("Localize onboarding flow")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Localize onboarding flow" })).toHaveAttribute("aria-current", "true");
    expect(url()).toBe("/roadmap/default?initiative=init-2");
  });
});

/* ─── Switching saves first (DS6, E1) ───────────────────────────────── */

describe("Roadmap panel: switching", () => {
  it("clicking a second bar while a title edit is typed sends that PATCH for the first, then shows the second", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    clickBar("init-1");
    await panel("Creative vetting pipeline");
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Creative vetting v2" } });
    clickBar("init-2");
    expect(await panel("Localize onboarding flow")).toBeInTheDocument();
    await waitFor(() => expect(patches).toEqual([{ id: "init-1", body: { title: "Creative vetting v2" } }]));
  });

  it("a title saved with Enter right before a switch still lands, though the panel moved on", async () => {
    let release!: () => void;
    holdPatch = new Promise((r) => (release = r));
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    clickBar("init-1");
    await panel("Creative vetting pipeline");
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Creative vetting v3" } });
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(patches).toHaveLength(1));
    clickBar("init-2");
    await panel("Localize onboarding flow");
    release();
    await waitFor(() => expect(detail["init-1"].title).toBe("Creative vetting v3"));
    expect(patches).toEqual([{ id: "init-1", body: { title: "Creative vetting v3" } }]);
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});

/* ─── Adding (DS4, DS13, R9) ────────────────────────────────────────── */

describe("Roadmap panel: adding", () => {
  async function fillAndCreate(title = "Partner launch") {
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: title } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2027-01-31" } });
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
  }

  it("an editor's row + opens create mode with the row's prefill and outlines the row header", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    const aside = await panel(copy.newHeading);
    expect(within(aside).getByText(copy.addToRow(KR.title))).toBeInTheDocument();
    await waitFor(() => expect(within(aside).getByRole("combobox", { name: "Key Result" })).toHaveTextContent(KR.title));
    const header = plus().closest(".lane-label") as HTMLElement;
    expect(header.style.outline).toBe("1px solid var(--rule)");
    expect(url()).toBe("/roadmap/default");
  });

  // protects=DS13
  it("the + sits outside the fold target, so a click never folds the row, and has a 44px coarse hit area", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    const fold = screen.getByRole("button", { name: KR.title, expanded: true });
    expect(fold.closest("[class*=cursor-pointer]")).not.toContainElement(plus());
    fireEvent.click(plus());
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(bar("init-1")).toBeInTheDocument();
    expect(plus().className).toContain("btn btn-line btn-sm");
    expect(plus().className).toContain("pointer-coarse:after:-inset-2");
    expect(plus()).toHaveStyle({ width: "28px", height: "28px" });
  });

  it("a team row's + is a sibling of its fold button", async () => {
    mockSaved({ groupBy: "team" });
    renderPage();
    const add = await screen.findByRole("button", { name: copy.addToRow("Growth") });
    const fold = screen.getByRole("button", { name: /^Growth/, expanded: true });
    expect(fold).not.toContainElement(add);
    fireEvent.click(add);
    expect(await panel(copy.newHeading)).toBeInTheDocument();
    expect(fold).toHaveAttribute("aria-expanded", "true");
  });

  it("a viewer gets no + and no Add initiative in the empty state", async () => {
    mockUseAuth.mockReturnValue(auth("viewer"));
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    expect(screen.queryByRole("button", { name: copy.addToRow(KR.title) })).toBeNull();
  });

  // protects=DS4
  it("the empty roadmap's Add initiative opens create mode for an editor, named for the roadmap", async () => {
    roadmapData = data([]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add initiative" }));
    const aside = await panel(copy.newHeading);
    expect(within(aside).getByText(copy.addToRow("All initiatives"))).toBeInTheDocument();
    expect(url()).toBe("/roadmap/default");
  });

  it("a viewer's empty roadmap has no Add initiative", async () => {
    mockUseAuth.mockReturnValue(auth("viewer"));
    roadmapData = data([]);
    renderPage();
    expect(await screen.findByText(/Nothing scheduled/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add initiative" })).toBeNull();
  });

  // protects=R9
  it("after Create the panel shows the new initiative and, once roadmap-data refetched, says Added.", async () => {
    const created = makeInitiative({ id: "init-new", title: "Partner launch", startDate: "2027-01-01", endDate: "2027-01-31" });
    posted = created;
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    roadmapData = data([INIT_1, INIT_2, created]);
    await fillAndCreate();
    expect(await panel("Partner launch")).toBeInTheDocument();
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(copy.added));
    expect(toastMock.success).not.toHaveBeenCalledWith(copy.addedHidden, expect.anything());
    expect(url()).toBe("/roadmap/default?initiative=init-new");
  });

  it("a new initiative the filters hide says so, and the toast's Edit filters opens Configure", async () => {
    posted = makeInitiative({ id: "init-new", title: "Partner launch", startDate: "2027-01-01", endDate: "2027-01-31" });
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    await fillAndCreate();
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(copy.addedHidden, expect.anything()));
    const options = toastMock.success.mock.calls.find((c) => c[0] === copy.addedHidden)![1] as { action: { label: string; onClick: () => void } };
    expect(options.action.label).toBe(copy.editFilters);
    options.action.onClick();
    expect(await panel("Configure")).toBeInTheDocument();
  });

  it("a cross-team initiative its plan's team shows gets Added.", async () => {
    mockUseAuth.mockReturnValue(auth("owner", "team-2"));
    const created = makeInitiative({ id: "init-new", title: "Partner launch", teamId: "team-1", startDate: "2027-01-01", endDate: "2027-01-31" });
    posted = created;
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    roadmapData = data([INIT_1, INIT_2, created]);
    await fillAndCreate();
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(copy.added));
  });

  it("a failed refetch after Create says Added. with no hidden message", async () => {
    posted = makeInitiative({ id: "init-new", title: "Partner launch", startDate: "2027-01-01", endDate: "2027-01-31" });
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    roadmapDataStatus = 500;
    await fillAndCreate();
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(copy.added));
    expect(toastMock.success).not.toHaveBeenCalledWith(copy.addedHidden, expect.anything());
  });

  // protects=P8
  it("a bar click while the create form has typed values asks first; Keep editing stays, Discard switches", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Half typed" } });
    clickBar("init-1");
    const dialog = await screen.findByRole("alertdialog", { name: copy.discardTitle });
    expect(within(dialog).getByRole("button", { name: copy.keepEditing })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: copy.keepEditing }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Half typed");
    expect(await panel(copy.newHeading)).toBeInTheDocument();

    clickBar("init-1");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: copy.discard }));
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
  });

  // fails_when=Discard keeps the same form mounted, so its typed values stay and the next switch drops them unasked (F1)
  it("the same row's + then Discard starts a clean form; the next switch asks only once something is typed again", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    const discardAfterPlus = async () => {
      fireEvent.click(plus());
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: copy.discard }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    };
    fireEvent.click(plus());
    await panel(copy.newHeading);
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Half typed" } });
    await discardAfterPlus();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(""));
    clickBar("init-1");
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(plus());
    await panel(copy.newHeading);
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "First go" } });
    await discardAfterPlus();
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Second go" } });
    clickBar("init-1");
    expect(await screen.findByRole("alertdialog", { name: copy.discardTitle })).toBeInTheDocument();
  });

  // fails_when=the hidden note shows for the new initiative before roadmap-data has refetched (M1)
  it("after Create, no hidden note flashes while roadmap-data refetches", async () => {
    const created = makeInitiative({ id: "init-new", title: "Partner launch", startDate: "2027-01-01", endDate: "2027-01-31" });
    posted = created;
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    server.use(
      http.get(`${BASE}/initiatives/roadmap-data`, async () => {
        await held;
        return HttpResponse.json({ success: true, data: data([INIT_1, INIT_2, created]) });
      }),
    );
    await fillAndCreate();
    expect(await panel("Partner launch")).toBeInTheDocument();
    await sleep(50);
    expect(screen.queryByText(copy.hiddenNote)).toBeNull();
    release();
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(copy.added));
    expect(screen.queryByText(copy.hiddenNote)).toBeNull();
  });

  it("an untouched create form switches with no question", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.click(plus());
    await panel(copy.newHeading);
    clickBar("init-1");
    expect(await panel("Creative vetting pipeline")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

/* ─── The timeline keeps its place ──────────────────────────────────── */

describe("Roadmap panel: the timeline keeps its scroll position", () => {
  it("a panel save and the roadmap refetch after it do not scroll the timeline back to today", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    const gantt = screen.getByTestId("roadmap-gantt");
    gantt.scrollLeft = 123;
    clickBar("init-1");
    await panel("Creative vetting pipeline");
    roadmapData = data([{ ...INIT_1, title: "Creative vetting v2" }, INIT_2]);
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Creative vetting v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    await waitFor(() => expect(bar("init-1")).toHaveAccessibleName(/^Creative vetting v2,/));
    expect(screen.getByTestId("roadmap-gantt").scrollLeft).toBe(123);
  });

  it("changing the view still scrolls the timeline to today", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    const gantt = screen.getByTestId("roadmap-gantt");
    gantt.scrollLeft = 123;
    fireEvent.click(screen.getByRole("button", { name: "Quarter" }));
    await waitFor(() => expect(screen.getByTestId("roadmap-gantt").scrollLeft).not.toBe(123));
  });
});

/* ─── Moving an initiative to another row (Task 8; R2, R12, DS7, DS15, DS17, DS18) ─── */

describe("Roadmap row move", () => {
  const move = roadmapCopy.rowMove;
  const KR2 = { ...KR, id: "kr-2", title: "Cut churn" } as KeyResult;
  const INIT_4 = makeInitiative({ id: "init-4", title: "Win back flow", startDate: "2026-08-01", endDate: "2026-09-01" });
  const MOVED_1 = INIT_1;
  const lane = (kr: KeyResult, initiatives: Initiative[]) =>
    ({ keyResult: kr, objectiveTitle: "Accelerate growth", objectiveId: "obj-1", planId: "plan-1", planName: "Q3 plan", initiatives });
  const twoRows = (first: Initiative[] = [INIT_1, INIT_2], second: Initiative[] = [INIT_4]): RoadmapData => ({
    swimLanes: [lane(KR, first), lane(KR2, second)],
    undatedInitiatives: [],
    dependencies: [],
    topLevelPlans: [],
  });

  // Row kr-1 spans y 0 to 200, kr-2 y 200 to 400; column 0 starts at x 320.
  let rects: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    roadmapData = twoRows();
    detail["init-4"] = INIT_4;
    // Runs the frame at once and returns no handle, so the hook's one-frame throttle never holds a later move.
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return null; });
    rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = (top: number, height: number, left = 0) =>
        ({ left, top, right: left + 4000, bottom: top + height, width: 4000, height, x: left, y: top, toJSON() {} }) as DOMRect;
      const key = this.getAttribute("data-row-key");
      if (key === "kr-1") return box(0, 200);
      if (key === "kr-2") return box(200, 200);
      if (this.hasAttribute("data-timeline-origin")) return box(0, 0, 320);
      return box(0, 0);
    });
  });
  afterEach(() => {
    rects.mockRestore();
    vi.unstubAllGlobals();
  });

  const rowOf = (id: string) => bar(id).closest("[data-row-key]")?.getAttribute("data-row-key");
  const rowEl = (key: string) => document.querySelector(`[data-row-key="${key}"]`) as HTMLElement;
  function dragTo(id: string, x: number, y: number) {
    fireEvent.pointerDown(bar(id), { button: 0, clientX: 600, clientY: 100 });
    fireEvent.pointerMove(bar(id), { clientX: x, clientY: y });
  }
  const drop = (id: string, x: number, y: number) => fireEvent.pointerUp(bar(id), { button: 0, clientX: x, clientY: y });
  const confirm = () => screen.findByRole("alertdialog", { name: move.confirmTitle(INIT_1.title) });
  const movedToast = async (message: string) => {
    await waitFor(() => expect(toastMock.mock.calls.some((c) => c[0] === message)).toBe(true));
    return toastMock.mock.calls.find((c) => c[0] === message)![1] as {
      duration: number;
      action: { label: string; onClick: () => void };
      cancel?: { label: string; onClick: () => void };
    };
  };
  /** Drags init-1 onto the Cut churn row and confirms; `refetched` is what roadmap-data answers after the move. */
  async function moveByDrag(refetched?: RoadmapData) {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 600, 300);
    drop("init-1", 600, 300);
    const dialog = await confirm();
    if (refetched) roadmapData = refetched;
    fireEvent.click(within(dialog).getByRole("button", { name: move.confirm }));
  }

  it("dropping on another row opens the confirm with one line per change, dates too, and sends nothing yet", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 900, 300);
    drop("init-1", 900, 300);
    const dialog = await confirm();
    const items = within(dialog).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAccessibleName(move.change(move.fields.keyResult, KR.title, KR2.title));
    expect(items[1]).toHaveAccessibleName(/^Dates: Jul 1 - Sep 15 becomes /);
    expect(within(dialog).getByText(move.undoHint)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: move.confirm })).toHaveFocus();
    expect(patches).toEqual([]);
  });

  it("Move sends one PATCH with every changed field", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 900, 300);
    drop("init-1", 900, 300);
    fireEvent.click(within(await confirm()).getByRole("button", { name: move.confirm }));
    await waitFor(() => expect(patches).toHaveLength(1));
    const { body } = patches[0];
    expect(Object.keys(body).sort()).toEqual(["endDate", "keyResultId", "startDate"]);
    expect(body.keyResultId).toBe("kr-2");
    expect(body.startDate).not.toBe(INIT_1.startDate);
  });

  it("Cancel sends nothing and the bar is back at its old row and dates", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 900, 300);
    drop("init-1", 900, 300);
    fireEvent.click(within(await confirm()).getByRole("button", { name: move.cancel }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(patches).toEqual([]);
    expect(rowOf("init-1")).toBe("kr-1");
    expect(bar("init-1")).toHaveAccessibleName(/^Creative vetting pipeline, Jul 1 to Sep 15,/);
  });

  it("a drop on the same row with new dates saves the dates only, with no confirm", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 900, 120);
    drop("init-1", 900, 120);
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(Object.keys(patches[0].body).sort()).toEqual(["endDate", "startDate"]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Move to row… lists the other visible rows, then the same confirm", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.contextMenu(bar("init-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: move.menuItem }));
    const dialog = await confirm();
    expect(within(dialog).queryByRole("button", { name: KR.title })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: KR2.title }));
    const item = await within(dialog).findByRole("listitem");
    expect(item).toHaveAccessibleName(move.change(move.fields.keyResult, KR.title, KR2.title));
    fireEvent.click(within(dialog).getByRole("button", { name: move.confirm }));
    await waitFor(() => expect(patches).toEqual([{ id: "init-1", body: { keyResultId: "kr-2" } }]));
  });

  // fails_when=an owner move keeps the old owner's name on the target row until the refetch (final review M1)
  it("an owner move shows the new owner's name on the target row at once", async () => {
    mockSaved({ groupBy: "owner" });
    roadmapData = twoRows(
      [{ ...INIT_1, ownerName: "Alice Smith" }, { ...INIT_2, ownerName: "Alice Smith" }],
      [{ ...INIT_4, ownerId: "u-2", ownerName: "Bob Jones" }],
    );
    let release!: () => void;
    holdPatch = new Promise<void>((r) => (release = r));
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.contextMenu(bar("init-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: move.menuItem }));
    const dialog = await confirm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Bob Jones" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: move.confirm }));
    await waitFor(() => expect(rowOf("init-1")).toBe("u-2"));
    expect(rowEl("u-2")).toHaveTextContent("Bob Jones");
    expect(rowEl("u-2")).not.toHaveTextContent("Alice Smith");
    expect(patches).toEqual([{ id: "init-1", body: { ownerId: "u-2" } }]);
    release();
  });

  // protects=DS7, Review Focus 1
  it("after Move the toast says Moved. with Undo for 8 s; Undo sends the old values and expected, and restores them", async () => {
    await moveByDrag(twoRows([INIT_2], [INIT_4, MOVED_1]));
    const opts = await movedToast(move.moved);
    expect(opts.duration).toBe(8000);
    expect(opts.action.label).toBe(roadmapCopy.board.undo);
    await waitFor(() => expect(rowOf("init-1")).toBe("kr-2"));
    roadmapData = twoRows();
    opts.action.onClick();
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ id: "init-1", body: { keyResultId: "kr-1", expected: { keyResultId: "kr-2" } } });
    await waitFor(() => expect(rowOf("init-1")).toBe("kr-1"));
    expect(toastMock).not.toHaveBeenCalledWith(move.notUndone);
  });

  // protects=DS8, P2
  it("a move the refetched roadmap no longer shows says so, with Edit filters beside Undo", async () => {
    await moveByDrag(twoRows([INIT_2], [INIT_4]));
    const opts = await movedToast(move.movedHidden);
    expect(opts.action.label).toBe(roadmapCopy.board.undo);
    expect(opts.cancel?.label).toBe(copy.editFilters);
    opts.cancel!.onClick();
    expect(await panel("Configure")).toBeInTheDocument();
  });

  // protects=E7
  it("an Undo the server answers 409 sends nothing more and says Not undone", async () => {
    await moveByDrag(twoRows([INIT_2], [INIT_4, MOVED_1]));
    const opts = await movedToast(move.moved);
    conflict = true;
    opts.action.onClick();
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(move.notUndone));
    await sleep(30);
    expect(patches).toHaveLength(2);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  // protects=E1, Review Focus 1
  it("Undo queued behind an in-flight panel edit runs after it, and each PATCH carries only its own fields", async () => {
    await moveByDrag(twoRows([INIT_2], [INIT_4, MOVED_1]));
    const opts = await movedToast(move.moved);
    let release!: () => void;
    holdPatch = new Promise((r) => (release = r));
    clickBar("init-1");
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Creative vetting v2" } });
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(patches).toHaveLength(2));
    opts.action.onClick();
    await sleep(30);
    expect(patches).toHaveLength(2);
    release();
    await waitFor(() => expect(patches).toHaveLength(3));
    expect(patches[1].body).toEqual({ title: "Creative vetting v2" });
    expect(patches[2].body).toEqual({ keyResultId: "kr-1", expected: { keyResultId: "kr-2" } });
  });

  it("a failed Move puts the bar back in its old row and says it did not save", async () => {
    failPatch = true;
    await moveByDrag();
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(roadmapCopy.list.failed));
    await waitFor(() => expect(rowOf("init-1")).toBe("kr-1"));
  });

  // fails_when=a refused team move says only that it did not save, not the server's reason (final review M3)
  it.each([400, 403])("a team move the server refuses with %i says the server's reason and puts the bar back", async (status) => {
    const reason = "You can only move work to a team you are in.";
    mockSaved({ groupBy: "team" });
    roadmapData = twoRows([INIT_1, INIT_2], [{ ...INIT_4, teamId: "team-2" }]);
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ params, request }) => {
        patches.push({ id: params.id as string, body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ success: false, error: reason }, { status });
      }),
    );
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.contextMenu(bar("init-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: move.menuItem }));
    const dialog = await confirm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Platform" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: move.confirm }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(reason));
    expect(toastMock.error).not.toHaveBeenCalledWith(roadmapCopy.list.failed);
    await waitFor(() => expect(rowOf("init-1")).toBe("team-1"));
  });

  // protects=DS17, Review Focus 4
  it("a drag that crossed into another row and is dropped below the last row sends nothing and the bar returns", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 900, 300);
    fireEvent.pointerMove(bar("init-1"), { clientX: 900, clientY: 900 });
    drop("init-1", 900, 900);
    await sleep(20);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(patches).toEqual([]);
    expect(bar("init-1")).toHaveAccessibleName(/^Creative vetting pipeline, Jul 1 to Sep 15,/);
  });

  // protects=DS15, R2
  it("over another row, the row gets a hairline rule outline and the live region names it; both clear on Escape and on drop", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 600, 300);
    expect(rowEl("kr-2").style.outline).toBe("1px solid var(--rule)");
    expect(rowEl("kr-1").style.outline).toBe("");
    expect(screen.getByTestId("roadmap-announcer")).toHaveTextContent(move.dragBadge(KR2.title));
    expect(screen.getByTestId("roadmap-drag-date-badge")).toHaveTextContent(move.dragBadge(KR2.title));
    expect(rowOf("init-1")).toBe("kr-1");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(rowEl("kr-2").style.outline).toBe(""));
    expect(screen.queryByTestId("roadmap-drag-date-badge")).toBeNull();

    dragTo("init-1", 600, 300);
    drop("init-1", 600, 300);
    await confirm();
    expect(rowEl("kr-2").style.outline).toBe("");
  });

  it("Escape in the confirm cancels", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 600, 300);
    drop("init-1", 600, 300);
    fireEvent.keyDown(await confirm(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(patches).toEqual([]);
  });

  // fails_when=a second move landing before the first one's refetch settled drops the first toast and its Undo (8b item 8)
  it("two overlapping moves each keep their Moved. toast with its own Undo", async () => {
    let release!: () => void;
    holdPatch = new Promise<void>((r) => (release = r));
    renderPage();
    await screen.findByTestId("roadmap-bar-init-2");
    const moveViaMenu = async (id: string, title: string) => {
      fireEvent.contextMenu(bar(id));
      fireEvent.click(await screen.findByRole("menuitem", { name: move.menuItem }));
      const dialog = await screen.findByRole("alertdialog", { name: move.confirmTitle(title) });
      fireEvent.click(within(dialog).getByRole("button", { name: KR2.title }));
      fireEvent.click(await within(dialog).findByRole("button", { name: move.confirm }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    };
    // Both PATCHes are in flight at once, then land one after the other.
    await moveViaMenu("init-1", INIT_1.title);
    await moveViaMenu("init-2", INIT_2.title);
    await waitFor(() => expect(patches).toHaveLength(2));
    roadmapData = twoRows([], [INIT_4, MOVED_1, INIT_2]);
    holdPatch = null;
    release();
    await waitFor(() => expect(toastMock.mock.calls.filter((c) => c[0] === move.moved)).toHaveLength(2));
    const undos = toastMock.mock.calls.filter((c) => c[0] === move.moved).map((c) => (c[1] as { action: { onClick: () => void } }).action);
    undos.forEach((a) => a.onClick());
    await waitFor(() => expect(patches).toHaveLength(4));
    expect(patches.slice(2).map((p) => p.id).sort()).toEqual(["init-1", "init-2"]);
  });

  // fails_when=Escape during a drag also closes the docked panel (8b item 9, DS15)
  it("Escape during a drag with the panel open cancels only the drag", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-2");
    clickBar("init-1");
    const aside = await panel("Creative vetting pipeline");
    const heading = within(aside).getByRole("heading", { level: 2, name: "Creative vetting pipeline" });
    heading.focus();
    dragTo("init-2", 600, 300);
    expect(rowEl("kr-2").style.outline).toBe("1px solid var(--rule)");
    fireEvent.keyDown(heading, { key: "Escape" });
    await waitFor(() => expect(rowEl("kr-2").style.outline).toBe(""));
    expect(screen.getByRole("complementary", { name: "Creative vetting pipeline" })).toBeInTheDocument();
    // With no drag, Escape still closes the panel.
    fireEvent.keyDown(heading, { key: "Escape" });
    await waitFor(() => expect(noPanel()).toBeNull());
  });

  // fails_when=the live region keeps the row's name after the target clears, so re-entering it is not read (8b item 10)
  it("the drag read-out clears when the target row clears, and re-entering the row reads it again", async () => {
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    dragTo("init-1", 600, 300);
    expect(screen.getByTestId("roadmap-announcer")).toHaveTextContent(move.dragBadge(KR2.title));
    fireEvent.pointerMove(bar("init-1"), { clientX: 600, clientY: 100 });
    await waitFor(() => expect(screen.getByTestId("roadmap-announcer")).toHaveTextContent(""));
    expect(screen.getByTestId("roadmap-announcer").textContent).toBe("");
    fireEvent.pointerMove(bar("init-1"), { clientX: 600, clientY: 300 });
    expect(screen.getByTestId("roadmap-announcer")).toHaveTextContent(move.dragBadge(KR2.title));
  });

  // fails_when=a move response with no initiative throws, or sends an Undo with an empty expected (8b item 11)
  it("a move response with no initiative says Moved. with no Undo", async () => {
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ params, request }) => {
        patches.push({ id: params.id as string, body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    await moveByDrag(twoRows([INIT_2], [INIT_4, MOVED_1]));
    const opts = await movedToast(move.moved);
    expect(opts.action).toBeUndefined();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("viewers see no Move to row… and get no row change from a drag", async () => {
    mockUseAuth.mockReturnValue(auth("viewer"));
    renderPage();
    await screen.findByTestId("roadmap-bar-init-1");
    fireEvent.contextMenu(bar("init-1"));
    await screen.findByRole("menuitem", { name: "Open detail" });
    expect(screen.queryByRole("menuitem", { name: move.menuItem })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    dragTo("init-1", 600, 300);
    expect(rowEl("kr-2").style.outline).toBe("");
    drop("init-1", 600, 300);
    await sleep(20);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(patches).toEqual([]);
  });
});
