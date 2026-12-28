/**
 * The roadmap's initiative side panel, view mode (Task 3; DS1, DS3, DS5, DS6,
 * DS8, DS10 to DS12, DS14, DS15). The save queue is the real hook, rendered in
 * the harness as Roadmap.tsx will hold it.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { http, HttpResponse } from "msw";
import { act, cleanup, fireEvent, renderWithProviders, screen, waitFor, within } from "@/test/test-utils";
import { toDateOnly } from "@/lib/date-only";
import type { CreatePrefill } from "./row-actions";
import { server } from "@/test/msw-server";
import { setViewportWidth } from "@/test/viewport";
import { useInitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { RoadmapInitiativePanel } from "./RoadmapInitiativePanel";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from "sonner";
// Create mode reads the current user (owner default) and the role (assignable teams).
const authState = vi.hoisted(() => ({ role: "admin" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u-2" }, activeTeamId: "t-2", currentWorkspace: { id: "ws1", role: authState.role } }),
}));
const toastError = (toast as unknown as { error: Mock }).error;

const copy = roadmapCopy.panel;
const WS = "ws1";
const BASE = `/api/workspaces/${WS}`;

type Row = Record<string, unknown> & { id: string };

function initiative(over: Partial<Row> = {}): Row {
  return {
    id: "i1",
    workspaceId: WS,
    teamId: "t-1",
    title: "Creative vetting pipeline",
    description: null,
    ownerId: "u-1",
    status: "in_progress",
    startDate: "2026-07-01",
    endDate: "2026-09-15",
    progressPercentage: "40",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-06-01T00:00:00Z",
    updatedAt: "2026-06-01T00:00:00Z",
    ownerName: "Alice Smith",
    ownerAvatarUrl: null,
    ...over,
  };
}

const KRS = [
  { id: "kr-1", title: "Lift activation to 40%", objectiveId: "o-1", objectiveTitle: "Grow", planId: "p-1", planName: "Q3 plan" },
  { id: "kr-2", title: "Cut churn", objectiveId: "o-2", objectiveTitle: "Keep", planId: "p-2", planName: "Q4 plan" },
];
const MEMBERS = [
  { userId: "u-1", fullName: "Alice Smith", email: "alice@example.com", avatarUrl: null, role: "editor" },
  { userId: "u-2", fullName: "Bob Jones", email: "bob@example.com", avatarUrl: null, role: "editor" },
];
const TEAMS = [
  { id: "t-1", name: "Growth" },
  { id: "t-2", name: "Platform" },
];
const DEPS = [
  { id: "d1", workspaceId: WS, fromInitiativeId: "i3", toInitiativeId: "i1", createdAt: "" },
  { id: "d2", workspaceId: WS, fromInitiativeId: "i1", toInitiativeId: "i4", createdAt: "" },
];

let rows: Record<string, Row>;
let patches: { id: string; body: Record<string, unknown> }[];
let patchStatus: number;

function mockApi({ deps = DEPS as unknown, depsStatus = 200 }: { deps?: unknown; depsStatus?: number } = {}) {
  server.use(
    http.get(`${BASE}/initiatives/key-results`, () => HttpResponse.json({ success: true, data: { keyResults: KRS } })),
    http.get(`${BASE}/initiatives/:id`, ({ params }) => {
      const row = rows[params.id as string];
      if (!row) return HttpResponse.json({ success: false, error: "Initiative not found" }, { status: 404 });
      return HttpResponse.json({
        success: true,
        data: {
          initiative: row,
          keyResultIds: [row.keyResultId ?? "kr-1"],
          kr: { id: row.keyResultId ?? "kr-1", title: KRS.find((k) => k.id === (row.keyResultId ?? "kr-1"))!.title, status: "on_track", currentValue: "1", baseline: "0", target: "2", unit: null, progressPercent: 50 },
          owner: { id: "u-1", fullName: "Alice Smith", avatarUrl: null },
          tags: [],
          comments: [],
          assignees: [{ userId: "u-2", fullName: "Bob Jones", avatarUrl: null }],
        },
      });
    }),
    http.get(`${BASE}/initiatives`, () =>
      HttpResponse.json({
        success: true,
        data: { initiatives: [initiative(), initiative({ id: "i3", title: "Data pipeline" }), initiative({ id: "i4", title: "Launch campaign" })] },
      }),
    ),
    http.get(`${BASE}/members`, () => HttpResponse.json({ success: true, data: { members: MEMBERS } })),
    http.get(`${BASE}/teams`, () => HttpResponse.json({ success: true, data: { teams: TEAMS } })),
    http.get(`${BASE}/initiative-dependencies`, () =>
      depsStatus === 200 ? HttpResponse.json({ success: true, data: deps }) : HttpResponse.json({ success: false }, { status: depsStatus }),
    ),
    http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
      const id = params.id as string;
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ id, body });
      if (patchStatus !== 200) return HttpResponse.json({ success: false, error: "boom" }, { status: patchStatus });
      const { keyResultId, progressPercentage, ...rest } = body;
      const next: Row = { ...rows[id], ...rest };
      if (keyResultId) next.keyResultId = keyResultId;
      if (progressPercentage !== undefined) next.progressPercentage = String(progressPercentage);
      if (body.status === "completed" && progressPercentage === undefined) next.progressPercentage = "100";
      rows[id] = next;
      return HttpResponse.json({ success: true, data: { initiative: next } });
    }),
  );
}

type PanelProps = Parameters<typeof RoadmapInitiativePanel>[0];
type HarnessProps = Partial<Omit<PanelProps, "saveQueue">>;

function Harness(props: HarnessProps & { handlers: Pick<PanelProps, "onClose" | "onGone" | "onEditFilters" | "onCreated"> }) {
  const saveQueue = useInitiativeSaveQueue(WS);
  const { handlers, ...rest } = props;
  return (
    <RoadmapInitiativePanel
      open
      workspaceId={WS}
      teamId={null}
      canEdit
      mode={{ kind: "view", initiativeId: "i1" }}
      hidden={false}
      saveQueue={saveQueue}
      {...handlers}
      {...rest}
    />
  );
}

function setup(props: HarnessProps = {}) {
  const handlers = { onClose: vi.fn(), onGone: vi.fn(), onEditFilters: vi.fn(), onCreated: vi.fn() };
  const view = renderWithProviders(<Harness handlers={handlers} {...props} />);
  const rerender = (p: HarnessProps) => view.rerender(<Harness handlers={handlers} {...props} {...p} />);
  return { ...handlers, rerender };
}

const panel = () => screen.getByRole("complementary");
const loaded = () => screen.findByRole("heading", { level: 2, name: "Creative vetting pipeline" });
const settle = () => act(() => new Promise((r) => setTimeout(r, 60)));
const live = () => document.querySelectorAll('[aria-live="polite"]');

async function pick(combobox: string, option: string | RegExp) {
  fireEvent.click(screen.getByRole("combobox", { name: combobox }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  authState.role = "admin";
  setViewportWidth(1440);
  rows = { i1: initiative(), i2: initiative({ id: "i2", title: "Second thing" }) };
  patches = [];
  patchStatus = 200;
  toastError.mockReset();
  mockApi();
});
afterEach(() => setViewportWidth(1024));

describe("RoadmapInitiativePanel, view", () => {
  // protects=DS1 header and section order
  it("shows the header, then Key Result, Schedule and ownership, Dependencies and Assignees", async () => {
    setup();
    const heading = await loaded();
    expect(panel()).toHaveAttribute("aria-labelledby", heading.id);
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("Active");
    const full = screen.getByRole("link", { name: "Open full page" });
    expect(full).toHaveAttribute("href", "/initiatives/i1");
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();

    // M3: section headings sit one level under the panel title.
    expect(panel().querySelectorAll(".rulehead h2")).toHaveLength(0);
    const heads = Array.from(panel().querySelectorAll(".rulehead h3")).map((h) => h.textContent);
    expect(heads).toEqual(["Key Result", "Schedule and ownership", "Dependencies", "Assignees"]);

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Creative vetting pipeline");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Key Result" })).toHaveTextContent("Lift activation to 40%"));
    expect(screen.getByRole("link", { name: "Q3 plan" })).toHaveAttribute("href", "/plans/p-1");
    expect(screen.getByLabelText("Start")).toHaveValue("2026-07-01");
    expect(screen.getByLabelText("End")).toHaveValue("2026-09-15");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Owner" })).toHaveTextContent("Alice Smith"));
    expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth");
    expect(screen.getByLabelText("Progress")).toHaveValue(40);

    const waits = await screen.findByRole("list", { name: copy.waitsOn });
    expect(within(waits).getByText("Data pipeline")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: copy.blocks })).getByText("Launch campaign")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.addDependency })).toBeInTheDocument();
    expect(screen.getByText("Bob Jones")).toBeInTheDocument();
  });

  it("changing status sends only { status }, then shows Saved", async () => {
    setup();
    await loaded();
    await pick("Status", "Blocked");
    await waitFor(() => expect(live()[0]).toHaveTextContent("Saved"));
    expect(patches).toEqual([{ id: "i1", body: { status: "blocked" } }]);
    expect(live()).toHaveLength(1);
    // DS10: the save line's wrapper carries the help text style, 16px --ink-2, never .caption.
    const line = live()[0].parentElement!;
    expect(line).toHaveClass("text-(--ink-2)", "text-(length:--step-0)");
    expect(line).not.toHaveClass("caption");
  });

  // fails_when=two quick saves race and the server ends on the older one (R8)
  it("two quick status changes send in order and the server ends on Active", async () => {
    rows.i1 = initiative({ status: "not_started" });
    setup();
    await loaded();
    await pick("Status", "Blocked");
    await pick("Status", "Active");
    await waitFor(() => expect(patches).toHaveLength(2));
    await waitFor(() => expect(live()[0]).toHaveTextContent("Saved"));
    expect(patches.map((p) => p.body)).toEqual([{ status: "blocked" }, { status: "in_progress" }]);
    expect(rows.i1.status).toBe("in_progress");
  });

  it("typing a title sends nothing until Enter or blur", async () => {
    setup();
    await loaded();
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Renamed pipeline" } });
    await settle();
    expect(patches).toEqual([]);
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { title: "Renamed pipeline" } }]));
    fireEvent.blur(title);
    await settle();
    expect(patches).toHaveLength(1);
  });

  it("changing the Key Result sends only { keyResultId }", async () => {
    setup();
    await loaded();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Key Result" })).toHaveTextContent("Lift activation"));
    await pick("Key Result", /Cut churn/);
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { keyResultId: "kr-2" } }]));
  });

  it("a PATCH 500 shows Not saved and Try again, keeps the chosen value, and Try again resends the same body", async () => {
    patchStatus = 500;
    setup();
    await loaded();
    await pick("Status", "Blocked");
    const notSaved = await screen.findByText("Not saved");
    expect(notSaved).toHaveClass("alert-drift");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("Blocked");
    patchStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(live()[0]).toHaveTextContent("Saved"));
    expect(patches.map((p) => p.body)).toEqual([{ status: "blocked" }, { status: "blocked" }]);
  });

  it("canEdit false renders every field read-only and says so", async () => {
    setup({ canEdit: false });
    await loaded();
    await screen.findByText("Data pipeline");
    expect(screen.getByText(copy.readOnly)).toBeInTheDocument();
    expect(panel().querySelectorAll("input, select, textarea, [role=combobox]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: copy.addDependency })).toBeNull();
    expect(within(panel()).getByText("Active")).toHaveClass("stamp");
    expect(screen.getByText("Alice Smith")).toBeInTheDocument();
  });

  // protects=DS11 synced dates are text, not disabled inputs
  it("a sync-locked initiative shows its dates as text with the Synced from line", async () => {
    rows.i1 = initiative({ externalIntegrationType: "jira", externalIntegrationId: "J-1" });
    setup();
    await loaded();
    expect(screen.queryByLabelText("Start")).toBeNull();
    expect(screen.queryByLabelText("End")).toBeNull();
    expect(screen.getByText("Jul 1, 2026")).toBeInTheDocument();
    expect(screen.getByText("Sep 15, 2026")).toBeInTheDocument();
    expect(screen.getByText("Synced from Jira. Change it there.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toBeEnabled();
  });

  it("a GET 404 calls onGone once", async () => {
    delete rows.i1;
    const { onGone } = setup();
    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
    await settle();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it("no dependencies shows the empty line; a viewer sees the read-only one", async () => {
    mockApi({ deps: [] });
    const { rerender } = setup();
    expect(await screen.findByText(copy.noDependencies)).toBeInTheDocument();
    rerender({ canEdit: false });
    expect(await screen.findByText(copy.noDependenciesReadOnly)).toBeInTheDocument();
  });

  it("a failed dependency query shows the section error with Try again, never the empty line", async () => {
    mockApi({ depsStatus: 500 });
    setup();
    await loaded();
    expect(await screen.findByText(copy.sectionFailed)).toBeInTheDocument();
    expect(screen.queryByText(copy.noDependencies)).toBeNull();
    mockApi({ deps: [] });
    fireEvent.click(within(screen.getByText(copy.sectionFailed).parentElement!).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(copy.noDependencies)).toBeInTheDocument();
  });

  it("Escape closes the panel; Escape while a Select is open closes only the Select", async () => {
    const { onClose } = setup();
    const heading = await loaded();
    fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
    const option = await screen.findByRole("option", { name: "Blocked" });
    fireEvent.keyDown(option, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("option", { name: "Blocked" })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(heading, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // protects=DS6 exit flush (E6): React fires no blur on close or unmount
  it("a valid End then Escape sends one { startDate, endDate } PATCH", async () => {
    const { onClose } = setup();
    await loaded();
    const end = screen.getByLabelText("End");
    fireEvent.change(end, { target: { value: "2026-09-30" } });
    fireEvent.keyDown(end, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { startDate: "2026-07-01", endDate: "2026-09-30" } }]));
  });

  it("progress 101 then another bar sends nothing and toasts draftDropped", async () => {
    const { rerender } = setup();
    await loaded();
    fireEvent.change(screen.getByLabelText("Progress"), { target: { value: "101" } });
    rerender({ mode: { kind: "view", initiativeId: "i2" } });
    expect(await screen.findByRole("heading", { level: 2, name: "Second thing" })).toBeInTheDocument();
    await settle();
    expect(patches).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(copy.draftDropped("Progress"));
  });

  it("a valid title draft flushes to the old initiative on a switch", async () => {
    const { rerender } = setup();
    await loaded();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Renamed" } });
    rerender({ mode: { kind: "view", initiativeId: "i2" } });
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { title: "Renamed" } }]));
  });

  // fails_when=the exit flush falls back to the old server Start while a Start save is in flight (revert)
  it("a new End then Escape while a Start save is in flight sends the new Start, not the old one", async () => {
    const gates: (() => void)[] = [];
    const held: Record<string, unknown>[] = [];
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        held.push(body);
        await new Promise<void>((r) => gates.push(r));
        return HttpResponse.json({ success: true, data: { initiative: { ...rows[params.id as string], ...body } } });
      }),
    );
    setup();
    await loaded();
    const start = screen.getByLabelText("Start");
    fireEvent.change(start, { target: { value: "2026-07-05" } });
    fireEvent.blur(start, { relatedTarget: null });
    await waitFor(() => expect(held).toHaveLength(1));
    const end = screen.getByLabelText("End");
    fireEvent.change(end, { target: { value: "2026-09-30" } });
    fireEvent.keyDown(end, { key: "Escape" });
    await act(async () => gates.shift()!());
    await waitFor(() => expect(held).toHaveLength(2));
    await act(async () => gates.shift()!());
    expect(held).toEqual([
      { startDate: "2026-07-05", endDate: "2026-09-15" },
      { startDate: "2026-07-05", endDate: "2026-09-30" },
    ]);
  });

  // fails_when=typing the saved title back over a failed edit sends nothing and Try again resends the edit
  it("after a failed title save, typing the original title back sends it", async () => {
    patchStatus = 500;
    setup();
    await loaded();
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Wrong name" } });
    fireEvent.blur(title);
    await screen.findByText("Not saved");
    patchStatus = 200;
    fireEvent.change(title, { target: { value: "Creative vetting pipeline" } });
    fireEvent.blur(title);
    await waitFor(() => expect(live()[0]).toHaveTextContent("Saved"));
    expect(patches.map((p) => p.body)).toEqual([{ title: "Wrong name" }, { title: "Creative vetting pipeline" }]);
    expect(title).toHaveValue("Creative vetting pipeline");
  });
});

describe("RoadmapInitiativePanel, final review fixes", () => {
  // fails_when=a key a later save carried stays in sent, so the panel keeps an old value (F3)
  it("after an unretried failure, a later saved title shows the server's value", async () => {
    patchStatus = 500;
    setup();
    await loaded();
    await pick("Status", "Blocked");
    await screen.findByText("Not saved");
    patchStatus = 200;
    // The server stores its own spelling, so only clearing sent shows it.
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push({ id: params.id as string, body });
        rows.i1 = { ...rows.i1, ...body, title: "Renamed by the server" };
        return HttpResponse.json({ success: true, data: { initiative: rows.i1 } });
      }),
    );
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.keyDown(title, { key: "Enter" });
    expect(await screen.findByRole("heading", { level: 2, name: "Renamed by the server" })).toBeInTheDocument();
    expect(title).toHaveValue("Renamed by the server");
  });

  // fails_when=an editor is offered teams the server refuses (F4)
  it("an editor's Team field lists the teams they can assign plus the current one", async () => {
    authState.role = "editor";
    server.use(
      http.get(`${BASE}/teams`, () => HttpResponse.json({ success: true, data: { teams: [...TEAMS, { id: "t-3", name: "Sales" }] } })),
      http.get(`${BASE}/me/teams`, () => HttpResponse.json({ success: true, data: { teams: [{ id: "t-2", name: "Platform", color: null, isDefault: false }] } })),
    );
    setup();
    await loaded();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth"));
    fireEvent.click(screen.getByRole("combobox", { name: "Team" }));
    await screen.findByRole("option", { name: "Platform" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Growth", "Platform"]);
  });

  // fails_when=a refused save offers Try again, hides the reason, or keeps showing the refused value (F4)
  it("a 403 shows the server's reason with no Try again and puts the saved team back", async () => {
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
        patches.push({ id: params.id as string, body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ success: false, error: "You can only assign work to your own teams." }, { status: 403 });
      }),
    );
    setup();
    await loaded();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth"));
    await pick("Team", "Platform");
    const reason = await screen.findByText("You can only assign work to your own teams.");
    expect(reason).toHaveClass("alert-drift");
    expect(screen.queryByRole("button", { name: copy.retry })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth");
    expect(patches).toHaveLength(1);
  });

  // fails_when=a 5xx after a refusal still shows the refusal with no Try again (8b item 1)
  it("a 500 after a 403 shows Not saved with Try again", async () => {
    const statuses = [403, 500];
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push({ id: params.id as string, body });
        const status = statuses.shift();
        if (!status) return HttpResponse.json({ success: true, data: { initiative: { ...rows.i1, ...body } } });
        return HttpResponse.json({ success: false, error: "You can only assign work to your own teams." }, { status });
      }),
    );
    setup();
    await loaded();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth"));
    await pick("Team", "Platform");
    await screen.findByText("You can only assign work to your own teams.");
    await pick("Status", "Blocked");
    expect(await screen.findByText("Not saved")).toHaveClass("alert-drift");
    fireEvent.click(screen.getByRole("button", { name: copy.retry }));
    await waitFor(() => expect(live()[0]).toHaveTextContent("Saved"));
    expect(patches.map((p) => p.body)).toEqual([{ teamId: "t-2" }, { status: "blocked" }, { status: "blocked" }]);
  });

  // fails_when=a 4xx on a two-key body drops both values with no way to send them again (8b item 3)
  // fails_when=a 4xx on the date pair offers a Try again that fails the same way (ruling F2-b, final review M6)
  it("a 400 on the date pair shows the server's reason with no Try again and puts the saved dates back", async () => {
    server.use(
      http.patch(`${BASE}/initiatives/:id`, async ({ request, params }) => {
        patches.push({ id: params.id as string, body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ success: false, error: "Dates fall outside the plan." }, { status: 400 });
      }),
    );
    setup();
    await loaded();
    const end = screen.getByLabelText("End");
    fireEvent.change(end, { target: { value: "2026-10-01" } });
    fireEvent.blur(end, { relatedTarget: null });
    expect(await screen.findByText("Dates fall outside the plan.")).toHaveClass("alert-drift");
    expect(screen.queryByRole("button", { name: copy.retry })).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("End")).toHaveValue("2026-09-15"));
    expect(patches.map((p) => p.body)).toEqual([{ startDate: "2026-07-01", endDate: "2026-10-01" }]);
  });

  // protects=controller ruling F5: the sync writes status and progress too
  it("a sync-locked initiative shows status and progress as text under the Synced from line and sends nothing for them", async () => {
    rows.i1 = initiative({ externalIntegrationType: "jira", externalIntegrationId: "J-1" });
    const { onClose } = setup();
    await loaded();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    expect(screen.queryByLabelText("Progress")).toBeNull();
    const grid = screen.getByText("Synced from Jira. Change it there.").parentElement!;
    expect(within(grid).getByText("Status")).toHaveClass("label");
    expect(within(grid).getByText("Active")).toHaveClass("text-(--ink-1)");
    expect(within(grid).getByText("40%")).toHaveClass("text-(--ink-1)");
    expect(screen.getByRole("combobox", { name: "Owner" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Team" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
    await settle();
    expect(patches).toEqual([]);
  });
});

describe("RoadmapInitiativePanel, states and checks", () => {
  it("while GET is pending the body is aria-busy with placeholders, and the header and Close are there", async () => {
    server.use(http.get(`${BASE}/initiatives/:id`, () => new Promise<never>(() => {})));
    setup();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(panel().querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(panel().querySelectorAll("[data-placeholder]").length).toBeGreaterThanOrEqual(3);
  });

  it("a GET 500 shows loadFailed with Try again", async () => {
    let fail = true;
    server.use(
      http.get(`${BASE}/initiatives/i1`, () =>
        fail ? HttpResponse.json({ success: false, error: "x" }, { status: 500 }) : undefined,
      ),
    );
    const { onGone } = setup();
    const alert = await screen.findByText(copy.loadFailed);
    expect(alert).toHaveClass("alert-drift");
    fail = false;
    server.resetHandlers();
    mockApi();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await loaded()).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
  });

  // protects=DS5: a bad value keeps the typed text, shows why under the field, sends nothing
  it("a 1-character title, end before start, or progress 101 shows the error under the field and sends nothing", async () => {
    setup();
    await loaded();
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "A" } });
    fireEvent.blur(title);
    expect(await screen.findByText(copy.titleTooShort)).toBeInTheDocument();
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(title).toHaveValue("A");

    const end = screen.getByLabelText("End");
    fireEvent.change(end, { target: { value: "2026-06-01" } });
    fireEvent.blur(end);
    expect(await screen.findByText(copy.endBeforeStart)).toBeInTheDocument();
    expect(end).toHaveAttribute("aria-invalid", "true");

    const progress = screen.getByLabelText("Progress");
    fireEvent.change(progress, { target: { value: "101" } });
    fireEvent.blur(progress);
    expect(await screen.findByText(copy.progressInvalid)).toBeInTheDocument();
    await settle();
    expect(patches).toEqual([]);
  });

  it("changing End sends one { startDate, endDate } PATCH on leaving the pair, not while inside it", async () => {
    setup();
    await loaded();
    const start = screen.getByLabelText("Start");
    const end = screen.getByLabelText("End");
    fireEvent.change(end, { target: { value: "2026-10-01" } });
    fireEvent.blur(end, { relatedTarget: start });
    await settle();
    expect(patches).toEqual([]);
    fireEvent.blur(start, { relatedTarget: null });
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { startDate: "2026-07-01", endDate: "2026-10-01" } }]));
  });

  it("Completed returning progress 100 shows 100 and the live region reads progressSet(100)", async () => {
    setup();
    await loaded();
    await pick("Status", "Completed");
    await waitFor(() => expect(live()[0]).toHaveTextContent(copy.progressSet(100)));
    expect(patches).toEqual([{ id: "i1", body: { status: "completed" } }]);
    expect(screen.getByLabelText("Progress")).toHaveValue(100);
  });

  it("a hidden initiative shows hiddenNote and Edit filters calls onEditFilters", async () => {
    const { onEditFilters } = setup({ hidden: true });
    await loaded();
    expect(screen.getByText(copy.hiddenNote)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.editFilters }));
    expect(onEditFilters).toHaveBeenCalledTimes(1);
  });

  it("the Close button flushes and calls onClose", async () => {
    const { onClose } = setup();
    await loaded();
    fireEvent.change(screen.getByLabelText("Progress"), { target: { value: "55" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(patches).toEqual([{ id: "i1", body: { progressPercentage: 55 } }]));
  });
});

describe("RoadmapInitiativePanel width (DS14)", () => {
  it("renders as a Sheet at 1199px and an aside at 1200px", async () => {
    setViewportWidth(1199);
    const { rerender } = setup();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    act(() => setViewportWidth(1200));
    rerender({});
    expect(await screen.findByRole("complementary")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("RoadmapInitiativePanel, create", () => {
  const now = new Date();
  const today = toDateOnly(now);
  const validEnd = toDateOnly(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  let posts: Record<string, unknown>[];
  let postStatus: number;
  beforeEach(() => {
    posts = [];
    postStatus = 201;
    server.use(
      http.post(`${BASE}/initiatives`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        posts.push(body);
        if (postStatus !== 201) return HttpResponse.json({ success: false, error: "boom" }, { status: postStatus });
        return HttpResponse.json({ success: true, data: { initiative: initiative({ id: "new-1", ...body }) } }, { status: 201 });
      }),
    );
  });

  const create = (prefill: CreatePrefill = {}, extra: HarnessProps = {}) =>
    setup({ mode: { kind: "create", prefill, rowTitle: "Lift activation to 40%" }, teamId: "t-1", ...extra });
  const title = () => screen.getByRole("textbox", { name: "Title" });
  const kr = () => screen.getByRole("combobox", { name: "Key Result" });
  const ready = () => waitFor(() => expect(screen.getByRole("combobox", { name: "Owner" })).toHaveTextContent("Bob Jones"));
  const beforeUnloadBlocked = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  async function fill({ name = "Partner launch", keyResult = "Cut churn", end = validEnd } = {}) {
    fireEvent.change(title(), { target: { value: name } });
    fireEvent.click(kr());
    fireEvent.click(await screen.findByRole("option", { name: keyResult }));
    fireEvent.change(screen.getByLabelText("End"), { target: { value: end } });
  }

  // protects=DS2 order, defaults and focus
  it("shows New initiative, the row caption, the DS2 field order, focus in Title and the defaults", async () => {
    create();
    expect(screen.getByRole("heading", { level: 2, name: copy.newHeading })).toBeInTheDocument();
    expect(screen.getByText(copy.addToRow("Lift activation to 40%"))).toBeInTheDocument();
    const labels = Array.from(panel().querySelectorAll(".label")).map((l) => l.textContent);
    expect(labels).toEqual(["Title", "Key Result", "End", "Start", "Owner", "Team", "Status"]);
    await waitFor(() => expect(title()).toHaveFocus());
    expect(title()).toHaveValue("");
    expect(screen.getByLabelText("Start")).toHaveValue(today);
    expect(screen.getByLabelText("End")).toHaveValue("");
    await ready();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Growth"));
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("Planned");
  });

  it("a Key Result row prefill shows that Key Result chosen", async () => {
    create({ keyResultId: "kr-2" });
    await waitFor(() => expect(kr()).toHaveTextContent("Cut churn"));
  });

  it("Team, Owner and Status row prefills show their value chosen and the Key Result empty", async () => {
    create({ teamId: "t-2" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Platform"));
    expect(kr().textContent).toBe("");
    cleanup();
    create({ ownerId: "u-1" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Owner" })).toHaveTextContent("Alice Smith"));
    cleanup();
    create({ status: "blocked" });
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("Blocked");
    expect(kr().textContent).toBe("");
  });

  it("an Objective row offers only that objective's Key Results, a Plan row only that plan's", async () => {
    create({ objectiveId: "o-2" });
    fireEvent.click(kr());
    expect(await screen.findByRole("option", { name: "Cut churn" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    cleanup();
    create({ planId: "p-1" });
    fireEvent.click(kr());
    expect(await screen.findByRole("option", { name: "Lift activation to 40%" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  // protects=DS2 searchable combobox, DS15 Escape closes the topmost layer only
  it("the Key Result combobox filters by typed text, and Escape closes only the list", async () => {
    const { onClose } = create();
    fireEvent.click(kr());
    await screen.findByRole("option", { name: "Lift activation to 40%" });
    const search = screen.getByRole("combobox", { name: copy.searchKeyResults });
    await waitFor(() => expect(search).toHaveFocus());
    fireEvent.change(search, { target: { value: "churn" } });
    await waitFor(() => expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Cut churn"]));
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  // fails_when=the server's 400 is the first message a bad form gets (Review Focus 5)
  it("blocks Create with the reason under the field, focuses the first invalid field, and sends nothing", async () => {
    create();
    await ready();
    const submit = screen.getByRole("button", { name: copy.create });
    fireEvent.change(title(), { target: { value: "A" } });
    fireEvent.click(submit);
    expect(await screen.findByText(copy.titleTooShort)).toBeInTheDocument();
    expect(title()).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(title()).toHaveFocus());

    fireEvent.change(title(), { target: { value: "Partner launch" } });
    fireEvent.click(submit);
    expect(await screen.findByText(copy.keyResultRequired)).toBeInTheDocument();
    expect(screen.getByText(copy.endRequired)).toBeInTheDocument();
    await waitFor(() => expect(kr()).toHaveFocus());
    expect(kr()).toHaveAttribute("aria-invalid", "true");

    fireEvent.click(kr());
    fireEvent.click(await screen.findByRole("option", { name: "Cut churn" }));
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2020-01-01" } });
    fireEvent.click(submit);
    expect(await screen.findByText(copy.endBeforeStart)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("End")).toHaveFocus());
    expect(screen.queryByText(copy.keyResultRequired)).toBeNull();
    await settle();
    expect(posts).toEqual([]);
  });

  it("a valid form POSTs one body with the Key Result link and calls onCreated", async () => {
    const { onCreated } = create();
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(posts).toEqual([
      { title: "Partner launch", startDate: today, endDate: validEnd, keyResultIds: ["kr-2"], ownerId: "u-2", teamId: "t-1", status: "not_started" },
    ]);
    expect(onCreated.mock.calls[0][0]).toMatchObject({ id: "new-1", teamId: "t-1", ownerId: "u-2", status: "not_started", planId: "p-2" });
  });

  it("a POST 500 keeps every typed value and shows panel.failed", async () => {
    postStatus = 500;
    const { onCreated } = create();
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    expect(await screen.findByText(copy.failed)).toHaveClass("alert-drift");
    expect(title()).toHaveValue("Partner launch");
    expect(kr()).toHaveTextContent("Cut churn");
    expect(screen.getByLabelText("End")).toHaveValue(validEnd);
    expect(onCreated).not.toHaveBeenCalled();
  });

  // protects=DS2/DS14 the footer stays put while the body scrolls
  it("Create and Cancel sit in the footer, outside the scrolling body", () => {
    create();
    for (const name of [copy.create, copy.cancel]) {
      const b = screen.getByRole("button", { name });
      expect(panel()).toContainElement(b);
      expect(b.closest(".overflow-y-auto")).toBeNull();
    }
    expect(screen.getByRole("button", { name: copy.create })).toHaveClass("btn-ink");
    expect(screen.getByRole("button", { name: copy.cancel })).toHaveClass("btn-line");
  });

  // protects=DS6 discard question
  it("with a typed title, Close and Escape ask first; Keep editing keeps every value; Discard closes", async () => {
    const { onClose } = create();
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const dialog = await screen.findByRole("alertdialog", { name: copy.discardTitle });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: copy.keepEditing })).toHaveFocus());
    fireEvent.click(within(dialog).getByRole("button", { name: copy.keepEditing }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(title()).toHaveValue("Partner launch");
    expect(kr()).toHaveTextContent("Cut churn");
    expect(screen.getByLabelText("End")).toHaveValue(validEnd);

    fireEvent.keyDown(title(), { key: "Escape" });
    const again = await screen.findByRole("alertdialog", { name: copy.discardTitle });
    fireEvent.click(within(again).getByRole("button", { name: copy.discard }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("below 1200px, Escape with a typed title asks first too", async () => {
    setViewportWidth(1024);
    const { onClose } = create();
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Partner launch" } });
    fireEvent.keyDown(title(), { key: "Escape" });
    expect(await screen.findByRole("alertdialog", { name: copy.discardTitle })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("an untouched form closes with no question, by Close or Escape", () => {
    const { onClose } = create();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(title(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  // protects=E5 the browser's own leave prompt only while there is typed work
  it("a typed title cancels beforeunload; Cancel asks first, and after Discard it does not, and onDirtyChange follows", async () => {
    const onDirtyChange = vi.fn();
    const { onClose } = create({}, { onDirtyChange });
    expect(beforeUnloadBlocked()).toBe(false);
    fireEvent.change(title(), { target: { value: "Partner launch" } });
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    expect(beforeUnloadBlocked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    const dialog = await screen.findByRole("alertdialog", { name: copy.discardTitle });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: copy.discard }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    expect(beforeUnloadBlocked()).toBe(false);
  });

  it("Cancel on an untouched form closes at once", () => {
    const { onClose } = create();
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  // fails_when=no teamId and no row team sends no team, and a multi-team editor gets the server's 400
  it("with no teamId and no row team, Team defaults to the active team and the POST carries it", async () => {
    const { onCreated } = create({}, { teamId: null });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Platform"));
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(posts[0]).toMatchObject({ teamId: "t-2" });
  });

  it("an untouched form with a defaulted team still closes with no question", async () => {
    const { onClose } = create({}, { teamId: null });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Platform"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // fails_when=teams that arrive after mount make the untouched form dirty, so a switch asks to discard (8b item 6)
  it.each([
    ["no team", null],
    ["a team the user cannot assign", "t-9"],
  ])("with %s and a cold teams query, the form stays clean until the user types", async (_name, teamId) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.use(
      http.get(`${BASE}/teams`, async () => {
        await gate;
        return HttpResponse.json({ success: true, data: { teams: TEAMS } });
      }),
    );
    const onDirtyChange = vi.fn();
    const { onClose } = create({}, { teamId, onDirtyChange });
    await ready();
    await act(async () => release());
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Platform"));
    await settle();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    expect(beforeUnloadBlocked()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.change(title(), { target: { value: "Partner launch" } });
    await waitFor(() => expect(onDirtyChange).toHaveBeenCalledWith(true));
  });

  // Key Results the team's list lacks: MSW returns kr-9 only for the workspace-wide request.
  const otherTeamKrs = () =>
    server.use(
      http.get(`${BASE}/initiatives/key-results`, ({ request }) => {
        const team = new URL(request.url).searchParams.get("teamId");
        const other = { id: "kr-9", title: "Grow partner revenue", objectiveId: "o-9", objectiveTitle: "Partners", planId: "p-9", planName: "Partner plan" };
        return HttpResponse.json({ success: true, data: { keyResults: team ? KRS : [...KRS, other] } });
      }),
    );

  it("a prefilled Key Result from another team shows its title", async () => {
    otherTeamKrs();
    create({ keyResultId: "kr-9" });
    await waitFor(() => expect(kr()).toHaveTextContent("Grow partner revenue"));
  });

  // fails_when=an Objective or Plan row from another team offers nothing, so Create can never pass
  it("an Objective row or a Plan row from another team offers its Key Results", async () => {
    otherTeamKrs();
    create({ objectiveId: "o-9" });
    fireEvent.click(kr());
    expect(await screen.findByRole("option", { name: "Grow partner revenue" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    cleanup();
    create({ planId: "p-9" });
    fireEvent.click(kr());
    expect(await screen.findByRole("option", { name: "Grow partner revenue" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  // fails_when=a team row prefills a team the user cannot assign, so Create meets a 403 (F4)
  it("a prefilled team the editor cannot assign falls back to the default team", async () => {
    authState.role = "editor";
    server.use(http.get(`${BASE}/me/teams`, () => HttpResponse.json({ success: true, data: { teams: [{ id: "t-2", name: "Platform", color: null, isDefault: false }] } })));
    const { onCreated } = create({ teamId: "t-1" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Team" })).toHaveTextContent("Platform"));
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(posts[0]).toMatchObject({ teamId: "t-2" });
  });

  // fails_when=a refused Create says Try again with no reason (F4)
  it("a POST 403 shows the server's reason, not Try again", async () => {
    server.use(http.post(`${BASE}/initiatives`, () => HttpResponse.json({ success: false, error: "You can only assign work to your own teams." }, { status: 403 })));
    create();
    await ready();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    expect(await screen.findByText("You can only assign work to your own teams.")).toHaveClass("alert-drift");
    expect(screen.queryByText(copy.failed)).toBeNull();
    expect(title()).toHaveValue("Partner launch");
  });

  it("after a Create, beforeunload is not cancelled", async () => {
    const { onCreated } = create();
    await ready();
    await fill();
    expect(beforeUnloadBlocked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    await waitFor(() => expect(beforeUnloadBlocked()).toBe(false));
  });
});
