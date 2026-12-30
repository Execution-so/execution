/**
 * /tasks: board, list, cycle line, filters in the URL and New task. no_claim:
 * the server is MSW, so role refusals and workspace scoping are
 * server/routes/tasks.test.ts's to prove.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, delay } from "msw";
import { useSearch } from "wouter";
import { QueryClient } from "@tanstack/react-query";
import { getQueryFn } from "@/lib/queryClient";
import { format, subDays } from "date-fns";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, within, waitFor, fireEvent, cleanup } from "@/test/test-utils";
import { setViewportWidth } from "@/test/viewport";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import type { TaskView } from "@shared/tasks";
import Tasks from "./Tasks";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from "sonner";
const toastMock = toast as unknown as Mock & { error: Mock; success: Mock };

const auth = vi.hoisted(() => ({ role: "editor" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "w1", role: auth.role }, user: { id: "u1" } }),
}));

const API = "/api/workspaces/w1";
const CYCLE = {
  id: "c14", workspaceId: "w1", teamId: "t1", number: 14, startsOn: "2026-11-24", endsOn: "2026-12-07",
  createdAt: "2026-11-01T00:00:00Z", stats: { total: 21, done: 9, cancelled: 0, unlinked: 6 },
};

const task = (n: number, f: Partial<TaskView> = {}) =>
  ({
    id: `task-${n}`, workspaceId: "w1", teamId: "t1", number: n, key: `ENG-${n}`, title: `Task ${n}`, description: null,
    status: "todo", priority: "none", assigneeId: null, creatorId: "u1", initiativeId: null, initiativeTitle: null,
    cycleId: "c14", dueDate: null, completedAt: null, createdAt: "2026-11-25T00:00:00Z", updatedAt: "2026-11-25T00:00:00Z",
    ...f,
  }) as unknown as TaskView;

const backlog = (from: number, n: number) => Array.from({ length: n }, (_, i) => task(from + i, { status: "backlog", cycleId: null }));
const FIXTURE = () => [
  task(41, { title: "Fix invite", priority: "high", assigneeId: "u1" }),
  task(38, { title: "SSO login", status: "in_progress", initiativeId: "i1", initiativeTitle: "SSO rollout" }),
  task(30, { title: "Ship docs", status: "done", completedAt: new Date() as never }),
  ...backlog(100, 12),
  task(90, { title: "Dropped", status: "cancelled" }),
];

let db: TaskView[];
let cyclesWeeks: number | null;
let teamRole: string;
let current: typeof CYCLE | null;
let integrations: { integrationType: string; status: string }[];
let gets: URLSearchParams[];
let patches: { key: string; body: Record<string, unknown> }[];
let posts: Record<string, unknown>[];
let failGet: (q: URLSearchParams) => boolean;
let holdGet: (q: URLSearchParams) => boolean;
let failPost: boolean;
let failPatch: boolean;

beforeEach(() => {
  auth.role = "editor";
  db = FIXTURE();
  cyclesWeeks = 2;
  teamRole = "editor";
  current = CYCLE;
  integrations = [];
  gets = [];
  patches = [];
  posts = [];
  failGet = () => false;
  holdGet = () => false;
  failPost = false;
  failPatch = false;
  toastMock.mockReset();
  toastMock.error.mockReset();
  toastMock.success.mockReset();
  localStorage.clear();
  setViewportWidth(1280);
  server.use(
    http.get(`${API}/teams`, () =>
      HttpResponse.json({
        success: true,
        data: {
          teams: [
            { id: "t0", name: "Company", isDefault: true, taskKey: null, cycleWeeks: null, color: null },
            { id: "t1", name: "Engineering", isDefault: false, taskKey: "ENG", cycleWeeks: cyclesWeeks, color: null },
          ],
        },
      }),
    ),
    http.get(`${API}/me/teams`, () =>
      HttpResponse.json({
        success: true,
        data: {
          teams: [
            { id: "t0", name: "Company", isDefault: true, color: null, role: "editor", isPrimaryTeam: false },
            { id: "t1", name: "Engineering", isDefault: false, color: null, role: teamRole, isPrimaryTeam: true },
          ],
        },
      }),
    ),
    http.get(`${API}/members`, () =>
      HttpResponse.json({
        success: true,
        data: { members: [{ userId: "u1", fullName: "Sam Adams", email: "s@x.io" }, { userId: "u2", fullName: "Rita Ko", email: "r@x.io" }] },
      }),
    ),
    http.get(`${API}/initiatives`, () => HttpResponse.json({ success: true, data: { initiatives: [{ id: "i1", title: "SSO rollout" }] } })),
    http.get(`${API}/integrations`, () => HttpResponse.json({ success: true, data: integrations })),
    http.get(`${API}/cycles/current`, () => HttpResponse.json({ success: true, data: current })),
    http.get(`${API}/cycles`, () => HttpResponse.json({ success: true, data: { items: current ? [current] : [], total: current ? 1 : 0 } })),
    http.get(`${API}/tasks`, async ({ request }) => {
      const q = new URL(request.url).searchParams;
      gets.push(q);
      if (holdGet(q)) await delay("infinite");
      if (failGet(q)) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      const st = q.get("status")?.split(",");
      const ini = q.get("initiativeId");
      const who = q.get("assigneeId");
      const rows = db
        .filter((t) => t.teamId === q.get("teamId"))
        .filter((t) => !st || st.includes(t.status))
        .filter((t) => !ini || (ini === "none" ? !t.initiativeId : t.initiativeId === ini))
        .filter((t) => !who || t.assigneeId === who)
        .sort((a, b) => a.number - b.number);
      const limit = Number(q.get("limit") ?? 50);
      const offset = Number(q.get("offset") ?? 0);
      return HttpResponse.json({ success: true, data: { items: rows.slice(offset, offset + limit), total: rows.length } });
    }),
    http.patch(`${API}/tasks/:key`, async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ key: String(params.key), body });
      if (failPatch) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      const i = db.findIndex((t) => t.key === params.key);
      db[i] = { ...db[i], ...body } as TaskView;
      return HttpResponse.json({ success: true, data: db[i] });
    }),
    http.post(`${API}/tasks`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      posts.push(body);
      if (failPost) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      const t = task(200 + posts.length, { title: String(body.title) });
      db.push(t);
      return HttpResponse.json({ success: true, data: t }, { status: 201 });
    }),
  );
});
afterEach(() => localStorage.clear());

function Probe() {
  return <output data-testid="search">{useSearch()}</output>;
}

function renderPage(path = "/tasks") {
  const user = userEvent.setup();
  renderWithProviders(
    <>
      <input aria-label="Elsewhere" />
      <Tasks />
      <Probe />
    </>,
    {
      initialPath: path,
      // The app's default queryFn: useWorkspaceIntegrations relies on it.
      queryClient: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "throw" }) } } }),
    },
  );
  return user;
}

const column = (s: string) => screen.getByTestId(`board-column-${s}`);
const cardIn = (s: string, title: string) => within(column(s)).getByRole("link", { name: title }).closest("article") as HTMLElement;
const search = () => screen.getByTestId("search").textContent ?? "";
const dataTransfer = () => ({ setData: vi.fn(), getData: vi.fn(() => ""), dropEffect: "move", effectAllowed: "move" });

async function moveVia(user: ReturnType<typeof userEvent.setup>, key: string, item: string) {
  await user.click(screen.getByRole("button", { name: copy.board.moveTo(key) }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("Tasks board", () => {
  // fails_when=a column or a side count is missing
  it("shows Todo, In progress and Done, with Backlog and Cancelled as counts", async () => {
    renderPage();
    expect(await within(column("todo")).findByRole("link", { name: "Fix invite" })).toBeInTheDocument();
    for (const s of ["todo", "in_progress", "done"]) {
      expect(within(column(s)).getByRole("heading")).toHaveTextContent(copy.status[s as "todo"]);
    }
    expect(await screen.findByRole("button", { name: "Backlog 12" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelled 1" })).toBeInTheDocument();
    // R-B: with cycles on, the columns carry cycle=current and the side counts never do.
    const sideCounts = gets.filter((q) => ["backlog", "cancelled"].includes(q.get("status") ?? "") && q.get("limit") === "0");
    expect(sideCounts.length).toBeGreaterThan(1);
    expect(sideCounts.some((q) => q.has("cycle"))).toBe(false);
    expect(gets.find((q) => q.get("status") === "done")?.get("cycle")).toBe("current");
  });

  // fails_when=the status menu sends the wrong PATCH or the card stays put
  it("choosing Done in the status menu sends the PATCH and moves the card", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await moveVia(user, "ENG-41", "Done");
    await waitFor(() => expect(patches).toEqual([{ key: "ENG-41", body: { status: "done" } }]));
    expect(within(column("done")).getByRole("link", { name: "Fix invite" })).toBeInTheDocument();
    expect(within(column("todo")).queryByRole("link", { name: "Fix invite" })).toBeNull();
  });

  // fails_when=a drop on a column sends nothing
  it("a drop on the Done column sends the same PATCH", async () => {
    renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    const dt = dataTransfer();
    fireEvent.dragStart(cardIn("todo", "Fix invite"), { dataTransfer: dt });
    fireEvent.dragOver(column("done"), { dataTransfer: dt });
    fireEvent.drop(column("done"), { dataTransfer: dt });
    await waitFor(() => expect(patches).toEqual([{ key: "ENG-41", body: { status: "done" } }]));
  });

  // DD7. fails_when=focus is lost after a menu move, or Undo sends the wrong status
  it("keeps focus on the moved card's Move to button, and Undo puts it back", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await moveVia(user, "ENG-41", "Done");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(column("done")).getByRole("button", { name: copy.board.moveTo("ENG-41") })),
    );
    expect(cardIn("done", "Fix invite")).toHaveClass("board-moved");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    const [message, opts] = toastMock.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toBe(copy.board.moved("ENG-41", "Done"));
    expect(opts.action.label).toBe("Undo");
    opts.action.onClick();
    await waitFor(() => expect(patches.at(-1)).toEqual({ key: "ENG-41", body: { status: "todo" } }));
  });

  // State table "Status change". fails_when=a failed move leaves the card in the new column, or says nothing
  it("a failed move puts the card back and says so", async () => {
    failPatch = true;
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await moveVia(user, "ENG-41", "Done");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(copy.board.failed));
    await waitFor(() => expect(within(column("todo")).getByRole("link", { name: "Fix invite" })).toBeInTheDocument());
    expect(within(column("done")).queryByRole("link", { name: "Fix invite" })).toBeNull();
    expect(toastMock).not.toHaveBeenCalled();
  });

  // DD8. fails_when=priority shows as an icon, or none renders an element
  it("shows priority as a word: high in .stamp-caution, none not at all", async () => {
    renderPage();
    const high = within(await screen.findByRole("link", { name: "Fix invite" }).then((l) => l.closest("article") as HTMLElement)).getByText("High");
    expect(high).toHaveClass("stamp", "stamp-caution");
    const plain = cardIn("in_progress", "SSO login");
    expect(plain.querySelector("[data-priority]")).toBeNull();
    expect(within(plain).getByText("SSO rollout")).toBeInTheDocument();
  });

  // DD9. fails_when=the board stacks on a phone, the counts move before Done, or the list loses its sticky title
  it("scrolls sideways below 768px with the counts after Done, and the list keeps the title sticky", async () => {
    setViewportWidth(600);
    localStorage.setItem("tasks.view", "board");
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    const grid = column("todo").parentElement as HTMLElement;
    expect(grid).toHaveClass("grid", "grid-flow-col", "auto-cols-[minmax(240px,1fr)]");
    expect(grid.parentElement).toHaveClass("tbl");
    const side = screen.getByTestId("board-side");
    expect(column("done").compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole("button", { name: copy.views.list }));
    const table = document.querySelector(".tbl-sticky > table") as HTMLElement;
    const row = within(table).getByRole("link", { name: "Fix invite" }).closest("tr") as HTMLElement;
    expect(row.querySelector("td:first-child")).toContainElement(within(row).getByRole("link", { name: "Fix invite" }));
  });

  // D4. fails_when=a column loads more than 50 at once, the counts carry a cycle, or Done is unbounded with cycles off
  it("pages each column, counts without a cycle, and bounds Done to 14 days with cycles off", async () => {
    cyclesWeeks = null;
    current = null;
    db = [...Array.from({ length: 120 }, (_, i) => task(i + 1)), ...backlog(500, 3)];
    const user = renderPage();
    await waitFor(() => expect(within(column("todo")).getAllByRole("article")).toHaveLength(50));
    await user.click(within(column("todo")).getByRole("button", { name: copy.board.showMore }));
    await waitFor(() => expect(within(column("todo")).getAllByRole("article")).toHaveLength(100));
    const counts = gets.filter((q) => q.get("status") === "backlog" && q.get("limit") === "0");
    expect(counts.length).toBeGreaterThan(0);
    expect(counts.every((q) => !q.has("cycle"))).toBe(true);
    expect(await screen.findByRole("button", { name: "Backlog 3" })).toBeInTheDocument();
    const done = gets.find((q) => q.get("status") === "done");
    expect(done?.get("completedSince")).toBe(format(subDays(new Date(), 14), "yyyy-MM-dd"));
    expect(done?.has("cycle")).toBe(false);
  });
});

describe("Tasks cycle line", () => {
  // fails_when=the line misreads the stats, or shows with no current cycle
  it("reads the current cycle and hides with none", async () => {
    renderPage();
    expect(await screen.findByTestId("cycle-line")).toHaveTextContent(
      "Cycle 14 · Nov 24 to Dec 7 · 9 of 21 done · 6 link to no initiative",
    );
    const todo = gets.find((q) => q.get("status") === "todo");
    expect(todo?.get("cycle")).toBe("current");
    expect(todo?.get("teamId")).toBe("t1");
    expect(todo?.has("assigneeId")).toBe(false);
  });

  it("is absent when there is no current cycle", async () => {
    current = null;
    renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    expect(screen.queryByTestId("cycle-line")).toBeNull();
  });

  // DD1. fails_when=the unlinked count is not a filter
  it("the unlinked count filters the board to tasks with no initiative", async () => {
    const user = renderPage();
    await user.click(await screen.findByRole("link", { name: "6 link to no initiative" }));
    await waitFor(() => expect(search()).toContain("initiative=none"));
    await waitFor(() => expect(within(column("in_progress")).queryByRole("link", { name: "SSO login" })).toBeNull());
    expect(within(column("todo")).getByRole("link", { name: "Fix invite" })).toBeInTheDocument();
    expect(gets.some((q) => q.get("initiativeId") === "none")).toBe(true);
  });

  // DD4. fails_when=an editor sees the cycles invitation, or a lead or admin does not
  it.each([
    ["admin", "editor", true],
    ["editor", "lead", true],
    ["editor", "editor", false],
  ])("with cycles off, workspace %s and team %s sees the invitation: %s", async (role, team, sees) => {
    auth.role = role;
    teamRole = team;
    cyclesWeeks = null;
    current = null;
    renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    if (sees) {
      expect(await screen.findByText(copy.cycle.off("ENG"))).toBeInTheDocument();
      expect(screen.getByRole("link", { name: copy.cycle.turnOn })).toHaveAttribute("href", "/settings?section=teams&team=t1");
    } else {
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByText(copy.cycle.off("ENG"))).toBeNull();
    }
  });
});

describe("Tasks states", () => {
  // DD2. fails_when=a loading column shows no skeleton
  it("a loading column shows three skeleton cards", async () => {
    holdGet = (q) => q.get("status") === "todo";
    renderPage();
    await waitFor(() => expect(column("todo").querySelectorAll(".skel")).toHaveLength(3));
    expect(column("todo").querySelector("[aria-busy='true']")).not.toBeNull();
  });

  // DD2. fails_when=one failed column blanks the board
  it("a failed column shows an alert with Retry while the others render", async () => {
    failGet = (q) => q.get("status") === "todo";
    renderPage();
    const alert = await waitFor(() => {
      const a = column("todo").querySelector(".alert-drift") as HTMLElement;
      expect(a).not.toBeNull();
      return a;
    });
    expect(within(alert).getByRole("button", { name: copy.board.retry })).toBeInTheDocument();
    expect(await within(column("in_progress")).findByRole("link", { name: "SSO login" })).toBeInTheDocument();
  });

  // DD2. fails_when=a failed Show more drops the loaded cards
  it("a failed Show more keeps the 50 and offers Retry", async () => {
    db = Array.from({ length: 120 }, (_, i) => task(i + 1));
    failGet = (q) => q.get("status") === "todo" && q.get("offset") === "50";
    const user = renderPage();
    await waitFor(() => expect(within(column("todo")).getAllByRole("article")).toHaveLength(50));
    await user.click(within(column("todo")).getByRole("button", { name: copy.board.showMore }));
    expect(await within(column("todo")).findByRole("button", { name: copy.board.retry })).toBeInTheDocument();
    expect(within(column("todo")).getAllByRole("article")).toHaveLength(50);
  });

  // DD3. fails_when=filters that match nothing show a blank board
  it("filters that match nothing say so, and Clear filters empties the query string", async () => {
    const user = renderPage("/tasks?assignee=u2");
    expect(await screen.findByText(copy.filters.noMatch)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: copy.filters.clear }));
    await waitFor(() => expect(search()).toBe(""));
  });

  it("an empty current cycle says what joins it", async () => {
    db = backlog(100, 2);
    renderPage();
    expect(await screen.findByText(copy.cycle.emptyCurrent(14))).toBeInTheDocument();
  });

  it("an empty column says how to fill it, and a zero count is text", async () => {
    db = [task(41, { title: "Fix invite" })];
    renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    expect(within(column("in_progress")).getByText(copy.board.emptyColumn)).toBeInTheDocument();
    expect(await screen.findByText("Backlog 0")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Backlog 0" })).toBeNull();
  });

  // Spec "Where it shows". fails_when=the Linear or Jira note is missing, or shows without them
  it.each([[[], false], [[{ integrationType: "linear", status: "active" }], true]])(
    "a team with no tasks sees the Pace empty state (integrations %j, note %s)",
    async (list, note) => {
      db = [];
      integrations = list as typeof integrations;
      renderPage();
      expect(await screen.findByText(copy.empty.title)).toBeInTheDocument();
      if (note) expect(await screen.findByText(copy.empty.otherTools)).toBeInTheDocument();
      else expect(screen.queryByText(copy.empty.otherTools)).toBeNull();
    },
  );
});

describe("Tasks filters and views", () => {
  // fails_when=a filter has no visible label
  it("labels every filter", async () => {
    renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    for (const l of [copy.team, copy.filters.assignee, copy.filters.cycle, copy.filters.initiative]) {
      expect(screen.getByRole("combobox", { name: l })).toBeVisible();
    }
  });

  // DD5. fails_when=changing a filter leaves the URL behind
  it("changing a filter updates the query string", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    const pick = async (name: string, option: string) => {
      await user.click(screen.getByRole("combobox", { name }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    await pick(copy.filters.assignee, "Rita Ko");
    await pick(copy.filters.cycle, "Cycle 14");
    await pick(copy.filters.initiative, "SSO rollout");
    expect(search()).toBe("assignee=u2&cycle=c14&initiative=i1");
    await pick(copy.filters.cycle, "Current");
    await pick(copy.filters.initiative, "Any initiative");
    await pick(copy.filters.assignee, "Anyone");
    expect(search()).toBe("");
    await pick(copy.filters.cycle, "No cycle");
    await pick(copy.filters.initiative, "No initiative");
    expect(search()).toBe("cycle=none&initiative=none");
    await pick(copy.team, "Company");
    expect(search()).toBe("team=t0");
    expect(screen.queryByRole("combobox", { name: copy.filters.cycle })).toBeNull();
  });

  it("keeps the new-task shortcut out of filter typeahead", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    screen.getByRole("combobox", { name: copy.team }).focus();
    await user.keyboard("c");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(search()).toBe("team=t0"));
  });

  // DD5. fails_when=the view is not remembered or a phone opens the board first
  it("keeps Board or List in localStorage, and a coarse pointer under 768px opens List", async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("coarse") && q.includes("767"), addEventListener() {}, removeEventListener() {} })) as never;
    const user = renderPage();
    expect(await screen.findByRole("button", { name: copy.views.list })).toHaveClass("sel");
    await user.click(screen.getByRole("button", { name: copy.views.board }));
    expect(localStorage.getItem("tasks.view")).toBe("board");
    expect(screen.getByRole("button", { name: copy.views.board })).toHaveClass("sel");
  });

  it("opens Board with nothing stored on a desktop", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: copy.views.board })).toHaveClass("sel");
  });
});

describe("New task", () => {
  // fails_when=New task shows on a team the editor is not in (the server answers 403)
  it("is offered only on a team the editor is in, or to an admin", async () => {
    server.use(
      http.get(`${API}/me/teams`, () =>
        HttpResponse.json({ success: true, data: { teams: [{ id: "t0", name: "Company", isDefault: true, color: null, role: "editor", isPrimaryTeam: true }] } }),
      ),
    );
    const user = renderPage("/tasks?team=t1");
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    expect(screen.queryByRole("button", { name: copy.newTask })).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard("c");
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    auth.role = "admin";
    renderPage("/tasks?team=t1");
    expect(await screen.findByRole("button", { name: copy.newTask })).toBeInTheDocument();
  });

  // fails_when=c fires inside a text field, or not at all
  it("c opens New task, but not while typing in an input", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await user.click(screen.getByLabelText("Elsewhere"));
    await user.keyboard("c");
    expect(screen.queryByRole("dialog")).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard("c");
    expect(await screen.findByRole("dialog", { name: copy.dialog.title })).toBeInTheDocument();
  });

  // fails_when=a dialog input has no visible label, or Create more closes the dialog
  it("labels every input, and Create more keeps the dialog open with the title cleared", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await user.click(screen.getByRole("button", { name: copy.newTask }));
    const dialog = await screen.findByRole("dialog", { name: copy.dialog.title });
    for (const l of [copy.dialog.taskTitle, copy.dialog.description, copy.dialog.status, copy.dialog.priority, copy.dialog.assignee, copy.dialog.initiative, copy.dialog.cycle, copy.dialog.due, copy.dialog.createMore]) {
      expect(within(dialog).getByLabelText(l)).toBeInTheDocument();
    }
    await user.type(within(dialog).getByLabelText(copy.dialog.taskTitle), "First");
    await user.click(within(dialog).getByLabelText(copy.dialog.createMore));
    await user.click(within(dialog).getByRole("button", { name: copy.dialog.create }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ teamId: "t1", title: "First" });
    await waitFor(() => expect(within(dialog).getByLabelText(copy.dialog.taskTitle)).toHaveValue(""));
    expect(screen.getByRole("dialog", { name: copy.dialog.title })).toBeInTheDocument();
  });

  it("submits the selected task properties and distinguishes automatic placement from no cycle", async () => {
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await user.click(screen.getByRole("button", { name: copy.newTask }));
    const form = within(await screen.findByRole("dialog", { name: copy.dialog.title }));
    const pick = async (label: string, option: string) => {
      const trigger = form.getByRole("combobox", { name: label });
      await user.click(trigger);
      await user.click(await screen.findByRole("option", { name: option }));
      expect(trigger).toHaveTextContent(option);
    };
    const submit = async (title: string) => {
      await user.type(form.getByLabelText(copy.dialog.taskTitle), title);
      await user.click(form.getByRole("button", { name: copy.dialog.create }));
      await waitFor(() => expect(form.getByLabelText(copy.dialog.taskTitle)).toHaveValue(""));
    };

    await user.click(form.getByLabelText(copy.dialog.createMore));
    await pick(copy.dialog.status, "In progress");
    await pick(copy.dialog.priority, "High");
    await pick(copy.dialog.assignee, "Rita Ko");
    await pick(copy.dialog.initiative, "SSO rollout");
    await pick(copy.dialog.cycle, "Cycle 14");
    await submit("Assigned");
    expect(posts[0]).toMatchObject({
      status: "in_progress", priority: "high", assigneeId: "u2", initiativeId: "i1", cycleId: "c14",
    });

    await pick(copy.dialog.assignee, copy.dialog.nobody);
    await pick(copy.dialog.initiative, copy.dialog.noInitiative);
    await pick(copy.dialog.cycle, copy.filters.noCycle);
    await submit("Unscheduled");
    expect(posts[1]).toMatchObject({ status: "in_progress", priority: "high", cycleId: null });
    expect(posts[1]).not.toHaveProperty("assigneeId");
    expect(posts[1]).not.toHaveProperty("initiativeId");

    await pick(copy.dialog.cycle, copy.dialog.cycleAuto);
    await submit("Automatic");
    expect(posts[2]).not.toHaveProperty("cycleId");
  });

  // DD2. fails_when=a failed create loses the typed title or closes the dialog
  it("a failed create keeps the dialog and the title, with the error inside it", async () => {
    failPost = true;
    const user = renderPage();
    await within(column("todo")).findByRole("link", { name: "Fix invite" });
    await user.click(screen.getByRole("button", { name: copy.newTask }));
    const dialog = await screen.findByRole("dialog", { name: copy.dialog.title });
    await user.type(within(dialog).getByLabelText(copy.dialog.taskTitle), "Keep me");
    await user.click(within(dialog).getByRole("button", { name: copy.dialog.create }));
    expect(await within(dialog).findByText(copy.dialog.failed)).toHaveClass("alert-drift");
    expect(within(dialog).getByLabelText(copy.dialog.taskTitle)).toHaveValue("Keep me");
  });
});
