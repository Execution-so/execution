import { describe, it, expect, vi, beforeEach, beforeAll, afterAll, type Mock } from "vitest";
import { fmtDays } from "./RoadmapBoardCard";
import { QueryClient, useQuery } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, within, waitFor, fireEvent, act, cleanup } from "@/test/test-utils";
import type { Initiative, RoadmapData } from "@/hooks/use-api";
import { RoadmapBoard, RoadmapBoardLoading } from "./RoadmapBoard";
import { useInitiativeSaveQueue, type InitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
import { toast } from "sonner";
const toastMock = toast as unknown as Mock & { error: Mock };

const KEY = ["/api/workspaces/ws-1/initiatives/roadmap-data", "all"] as const;
const TODAY = "2026-11-25";
const FAILED = "That did not save. Try again.";
const NOT_UNDONE = "Not undone. It changed since the move.";

function makeInit(overrides: Partial<Initiative> = {}): Initiative {
  return {
    id: "i-a",
    workspaceId: "ws-1",
    teamId: "team-1",
    title: "Launch billing",
    description: null,
    ownerId: "user-1",
    status: "not_started",
    startDate: "2026-12-10",
    endDate: "2026-12-20",
    progressPercentage: "0",
    externalLink: null,
    externalIntegrationType: null,
    externalIntegrationId: null,
    externalLastSyncedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ownerName: "Alice",
    ownerAvatarUrl: null,
    assignees: [],
    ...overrides,
  };
}

const KANBAN = [
  makeInit(),
  makeInit({ id: "i-b", title: "Billing emails", status: "in_progress", progressPercentage: "40" }),
  makeInit({ id: "i-c", title: "Checkout", status: "in_progress" }),
  makeInit({ id: "i-d", title: "Dunning", status: "completed", progressPercentage: "60.00" }),
];

type Props = Partial<Parameters<typeof RoadmapBoard>[0]>;
type Patch = { id: string; body: Record<string, unknown> };
let patches: Patch[];
let failIds: Set<string>;
let held: Map<string, Promise<void>>;
/** The server's rows: a PATCH applies to them, and a body with expected that differs gets 409 (E7). */
let rows: Map<string, Initiative>;
/** The page's save queue, which the board's Undo runs through (DS7). */
let queue: InitiativeSaveQueue;

function Harness(props: Props) {
  const { data } = useQuery<RoadmapData>({ queryKey: KEY, queryFn: () => new Promise(() => {}), enabled: false });
  queue = useInitiativeSaveQueue("ws-1");
  const initiatives = (data?.swimLanes ?? []).flatMap((l) =>
    l.initiatives.map((i) => ({ ...i, keyResultId: l.keyResult.id, keyResultTitle: l.keyResult.title })),
  );
  return (
    <RoadmapBoard
      viewType="kanban"
      initiatives={initiatives}
      statuses={undefined}
      card={{ owner: true, progress: true }}
      teamColor={null}
      driftIds={new Set()}
      canEdit
      workspaceId="ws-1"
      teamId={null}
      today={TODAY}
      saveQueue={queue}
      {...props}
    />
  );
}

function setup(initiatives: Initiative[], props: Props = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
  rows = new Map(initiatives.map((i) => [i.id, i]));
  queryClient.setQueryData<RoadmapData>(KEY, {
    swimLanes: [{ keyResult: { id: "kr-1", title: "Grow revenue" }, initiatives } as unknown as RoadmapData["swimLanes"][number]],
    undatedInitiatives: [],
    dependencies: [],
    topLevelPlans: [],
  });
  const user = userEvent.setup();
  renderWithProviders(<Harness {...props} />, { queryClient });
  return { user, queryClient };
}

const column = (c: string) => screen.getByTestId(`board-column-${c}`);
const cardIn = (c: string, title: string) =>
  within(column(c)).getByRole("link", { name: title }).closest("article") as HTMLElement;
const moveButton = (title: string) => screen.getByRole("button", { name: `Move ${title} to` });
const dataTransfer = () => ({ setData: vi.fn(), getData: vi.fn(() => ""), dropEffect: "move", effectAllowed: "move" });

async function moveVia(user: ReturnType<typeof userEvent.setup>, title: string, item: string | RegExp) {
  await user.click(moveButton(title));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

function toastArgs(i: number) {
  return toastMock.mock.calls[i] as [string, { duration: number; action: { label: string; onClick: () => void } }];
}

beforeEach(() => {
  toastMock.mockReset();
  toastMock.error.mockReset();
  patches = [];
  failIds = new Set();
  held = new Map();
  server.use(
    http.patch("/api/workspaces/ws-1/initiatives/:id", async ({ request, params }) => {
      const id = params.id as string;
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ id, body });
      const wait = held.get(id);
      if (wait) await wait;
      if (failIds.has(id)) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      const row = rows.get(id)!;
      const { expected, ...fields } = body as { expected?: Record<string, unknown> } & Record<string, unknown>;
      // As the server compares: progress as a number, dates by their first 10 characters.
      const norm = (k: string, v: unknown) => (k === "progressPercentage" ? Number(v) : k.endsWith("Date") ? String(v).slice(0, 10) : v);
      const r = row as unknown as Record<string, unknown>;
      if (expected && Object.keys(expected).some((k) => norm(k, r[k]) !== norm(k, expected[k]))) {
        return HttpResponse.json({ success: false, error: "changed" }, { status: 409 });
      }
      const next = { ...row, ...fields } as Initiative;
      if (fields.progressPercentage !== undefined) next.progressPercentage = String(fields.progressPercentage);
      else if (fields.status === "completed" && row.status !== "completed") next.progressPercentage = "100";
      rows.set(id, next);
      return HttpResponse.json({ success: true, data: { initiative: next } });
    }),
  );
});

describe("RoadmapBoard kanban columns", () => {
  it("kanban shows the four default columns with counts and no Cancelled", () => {
    setup([...KANBAN, makeInit({ id: "i-x", title: "Gone", status: "cancelled" })]);
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual([
      "Planned, 1 initiative",
      "Active, 2 initiatives",
      "Blocked, 0 initiatives",
      "Completed, 1 initiative",
    ]);
  });

  it("kanban shows a Cancelled column only when the status filter lists it", () => {
    setup([makeInit(), makeInit({ id: "i-x", title: "Gone", status: "cancelled" })], { statuses: ["not_started", "cancelled"] });
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual([
      "Planned, 1 initiative",
      "Cancelled, 1 initiative",
    ]);
  });

  it("an empty status list shows no columns", () => {
    setup(KANBAN, { statuses: [] });
    expect(screen.queryAllByRole("list")).toHaveLength(0);
  });
});

describe("RoadmapBoard now next later columns", () => {
  const NNL = [
    makeInit({ id: "n-1", title: "Old work", status: "in_progress", startDate: "2026-11-01", endDate: "2026-11-20" }),
    makeInit({ id: "n-2", title: "Soon work", startDate: "2026-12-10", endDate: "2026-12-20" }),
    makeInit({ id: "n-3", title: "Far work", startDate: "2027-06-01", endDate: "2027-06-20" }),
    makeInit({ id: "n-4", title: "Shipped", status: "completed", startDate: "2026-09-01", endDate: "2026-09-20" }),
  ];

  it("now next later places cards by start date and tags overdue work", () => {
    setup(NNL, { viewType: "now_next_later" });
    expect(within(cardIn("now", "Old work")).getByText("Overdue")).toHaveClass("stamp", "stamp-caution");
    expect(within(cardIn("next", "Soon work")).queryByText("Overdue")).toBeNull();
    expect(cardIn("later", "Far work")).toBeTruthy();
    expect(screen.queryByTestId("board-column-done")).toBeNull();
  });

  it("now next later shows Done only when the filter lists completed", () => {
    setup(NNL, { viewType: "now_next_later", statuses: ["not_started", "in_progress", "completed"] });
    expect(cardIn("done", "Shipped")).toBeTruthy();
  });

  it("now next later column headers show their date rule", () => {
    setup(NNL, { viewType: "now_next_later" });
    expect(within(column("now")).getByText("Starts by today")).toBeInTheDocument();
    expect(within(column("next")).getByText("Starts in the next 90 days")).toBeInTheDocument();
    expect(within(column("later")).getByText("Starts after 90 days")).toBeInTheDocument();
  });
});

describe("RoadmapBoard kanban moves", () => {
  it("Move to Active sends the status and toasts with Undo", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(patches).toEqual([{ id: "i-a", body: { status: "in_progress" } }]);
    const [message, opts] = toastArgs(0);
    expect(message).toBe("Moved to Active.");
    expect(opts.duration).toBe(8000);
    expect(opts.action.label).toBe("Undo");
    expect(cardIn("in_progress", "Launch billing")).toBeTruthy();
  });

  // fails_when=a move response with no initiative throws, or offers an Undo with an empty expected (8b item 11)
  it("a move response with no initiative still says Moved, with no Undo", async () => {
    server.use(
      http.patch("/api/workspaces/ws-1/initiatives/:id", async ({ request, params }) => {
        patches.push({ id: params.id as string, body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ success: true, data: {} });
      }),
    );
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    const [message, opts] = toastArgs(0);
    expect(message).toBe("Moved to Active.");
    expect(opts.action).toBeUndefined();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  // protects=DS7, E7
  it("Undo after a second move sends the captured old values with expected, and the server's 409 says Not undone", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    await moveVia(user, "Launch billing", "Blocked");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(2));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(patches).toHaveLength(3));
    expect(patches[2]).toEqual({ id: "i-a", body: { status: "not_started", expected: { status: "in_progress" } } });
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(NOT_UNDONE));
    expect(patches).toHaveLength(3);
    expect(rows.get("i-a")!.status).toBe("blocked");
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("Undo with no later change restores the old values", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(rows.get("i-a")!.status).toBe("not_started"));
    expect(patches[1]).toEqual({ id: "i-a", body: { status: "not_started", expected: { status: "in_progress" } } });
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  // protects=E1
  it("Undo queued behind an in-flight edit of the same initiative runs after it", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    let release!: () => void;
    held.set("i-a", new Promise<void>((r) => { release = r; }));
    act(() => void queue.enqueue("i-a", { title: "Launch billing v2" }));
    await waitFor(() => expect(patches).toHaveLength(2));
    act(() => toastArgs(0)[1].action.onClick());
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(patches).toHaveLength(2);
    release();
    await waitFor(() => expect(patches).toHaveLength(3));
    expect(patches[2].body).toEqual({ status: "not_started", expected: { status: "in_progress" } });
  });

  it("Move to Completed then Undo restores status and progress", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Billing emails", "Completed");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(patches[0]).toEqual({ id: "i-b", body: { status: "completed" } });
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ id: "i-b", body: { status: "in_progress", progressPercentage: 40, expected: { status: "completed", progressPercentage: 100 } } });
    await waitFor(() => expect(rows.get("i-b")).toMatchObject({ status: "in_progress", progressPercentage: "40" }));
  });

  // protects=R7, DS7
  it("Move to Completed, a progress edit, then Undo is refused, so the edited progress stays", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Billing emails", "Completed");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    await act(() => queue.enqueue("i-b", { progressPercentage: 70 }));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(NOT_UNDONE));
    expect(rows.get("i-b")).toMatchObject({ status: "completed", progressPercentage: "70" });
  });

  it("moving out of Completed then Undo keeps the old progress", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Dunning", "Active");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ id: "i-d", body: { status: "completed", expected: { status: "in_progress" } } });
  });

  // protects=R7
  it("a status move, a progress edit, then Undo: the status goes back and the edited progress stays", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Billing emails", "Blocked");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    await act(() => queue.enqueue("i-b", { progressPercentage: 70 }));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(patches).toHaveLength(3));
    expect(patches[2]).toEqual({ id: "i-b", body: { status: "in_progress", expected: { status: "blocked" } } });
    await waitFor(() => expect(rows.get("i-b")).toMatchObject({ status: "in_progress", progressPercentage: "70" }));
    expect(toastMock).not.toHaveBeenCalledWith(NOT_UNDONE);
  });

  it("Move to Completed says progress is set to 100%", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Completed");
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(toastArgs(0)[0]).toBe("Moved to Completed. Progress set to 100%.");
  });

  it("a drop on a column moves the card", async () => {
    setup(KANBAN);
    const dt = dataTransfer();
    fireEvent.dragStart(cardIn("not_started", "Launch billing"), { dataTransfer: dt });
    expect(dt.setData).toHaveBeenCalledWith("text/plain", "i-a");
    fireEvent.dragOver(column("blocked"), { dataTransfer: dt });
    fireEvent.drop(column("blocked"), { dataTransfer: dt });
    await waitFor(() => expect(patches).toEqual([{ id: "i-a", body: { status: "blocked" } }]));
  });

  it("a drop on the card's own column sends nothing", async () => {
    setup(KANBAN);
    const dt = dataTransfer();
    fireEvent.dragStart(cardIn("not_started", "Launch billing"), { dataTransfer: dt });
    fireEvent.drop(column("not_started"), { dataTransfer: dt });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(patches).toHaveLength(0);
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("a failed save shows the failed toast and the card returns", async () => {
    failIds.add("i-a");
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(FAILED));
    await waitFor(() => expect(cardIn("not_started", "Launch billing")).toBeTruthy());
  });

  it("a failed save shows only the failed toast", async () => {
    failIds.add("i-a");
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(FAILED));
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("two quick moves of two cards each get their own toast", async () => {
    let release!: () => void;
    held.set("i-a", new Promise<void>((r) => { release = r; }));
    failIds.add("i-a");
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await moveVia(user, "Checkout", "Blocked");
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith("Moved to Blocked.", expect.anything()));
    release();
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(FAILED));
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("two quick moves both toast when both saves land", async () => {
    let release!: () => void;
    held.set("i-a", new Promise<void>((r) => { release = r; }));
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await moveVia(user, "Checkout", "Blocked");
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith("Moved to Blocked.", expect.anything()));
    release();
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith("Moved to Active.", expect.anything()));
  });

  it("after a move, focus is on the moved card's Move to button", async () => {
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(column("in_progress")).getByRole("button", { name: "Move Launch billing to" })),
    );
  });

  it("a failed move leaves focus on the card's Move to button in its old column", async () => {
    failIds.add("i-a");
    let release!: () => void;
    held.set("i-a", new Promise<void>((r) => { release = r; }));
    const { user } = setup(KANBAN);
    await moveVia(user, "Launch billing", "Active");
    // The optimistic move takes focus to the new column first, as in production.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(column("in_progress")).getByRole("button", { name: "Move Launch billing to" })),
    );
    release();
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(FAILED));
    await waitFor(() =>
      expect(document.activeElement).toBe(within(column("not_started")).getByRole("button", { name: "Move Launch billing to" })),
    );
  });

  it("Escape closes the menu and keeps focus on the Move to button", async () => {
    const { user } = setup(KANBAN);
    await user.click(moveButton("Launch billing"));
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(moveButton("Launch billing"));
    expect(patches).toHaveLength(0);
  });
});

describe("RoadmapBoard now next later moves", () => {
  const NOW_CARD = makeInit({ startDate: "2026-10-01", endDate: "2026-10-11" });

  it("previews date changes on drag and lets the editor cancel or confirm", async () => {
    const { user } = setup([NOW_CARD], { viewType: "now_next_later" });
    const drag = () => {
      const dt = dataTransfer();
      fireEvent.dragStart(cardIn("now", "Launch billing"), { dataTransfer: dt });
      fireEvent.drop(column("next"), { dataTransfer: dt });
    };
    drag();
    expect(await screen.findByRole("dialog")).toHaveTextContent("2026-11-26");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(patches).toEqual([]);
    drag();
    await user.click(screen.getByRole("button", { name: "Reschedule" }));
    await waitFor(() => expect(patches).toHaveLength(1));
  });

  it("Move to Next on now next later sends the smallest move", async () => {
    const { user } = setup([NOW_CARD], { viewType: "now_next_later" });
    await moveVia(user, "Launch billing", /^Next/);
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ id: "i-a", body: { startDate: "2026-11-26", endDate: "2026-12-06" } });
    await waitFor(() => expect(cardIn("next", "Launch billing")).toBeTruthy());
  });

  it("now next later menu items show the dates the move sets", async () => {
    const { user } = setup([NOW_CARD], { viewType: "now_next_later" });
    await user.click(moveButton("Launch billing"));
    expect(await screen.findByRole("menuitem", { name: "Next: Nov 26 to Dec 6" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Now/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Done/ })).toBeNull();
  });

  it("Undo on now next later sends the old dates", async () => {
    const { user } = setup([NOW_CARD], { viewType: "now_next_later" });
    await moveVia(user, "Launch billing", /^Next/);
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    act(() => toastArgs(0)[1].action.onClick());
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({
      id: "i-a",
      body: { startDate: "2026-10-01", endDate: "2026-10-11", expected: { startDate: patches[0].body.startDate, endDate: patches[0].body.endDate } },
    });
  });

  describe("west of UTC", () => {
    let prevTz: string | undefined;
    beforeAll(() => {
      prevTz = process.env.TZ;
      process.env.TZ = "America/Los_Angeles";
    });
    afterAll(() => {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    });

    it("control: this process is west of UTC", () => {
      expect(new Date("2026-11-26").getDate()).toBe(25);
    });

    it("the toast shows the new dates in the viewer's calendar", async () => {
      const { user } = setup([NOW_CARD], { viewType: "now_next_later" });
      await moveVia(user, "Launch billing", /^Next/);
      await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
      expect(toastArgs(0)[0]).toBe("Moved to Next: starts Nov 26, ends Dec 6.");
      expect(patches[0]).toEqual({ id: "i-a", body: { startDate: "2026-11-26", endDate: "2026-12-06" } });
    });
  });
});

describe("RoadmapBoard who can move what", () => {
  it("a synced card cannot move", async () => {
    const { user } = setup([makeInit({ externalIntegrationType: "jira", externalIntegrationId: "J-1" })]);
    const card = cardIn("not_started", "Launch billing");
    expect(card.getAttribute("draggable")).toBe("false");
    expect(within(card).getByText("Jira")).toHaveClass("stamp", "stamp-quiet");
    await user.click(moveButton("Launch billing"));
    expect(await screen.findByText("Synced from Jira. Change it there.")).toBeInTheDocument();
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item).toHaveAttribute("aria-disabled", "true");
    const dt = dataTransfer();
    fireEvent.dragStart(card, { dataTransfer: dt });
    fireEvent.drop(column("blocked"), { dataTransfer: dt });
    expect(patches).toHaveLength(0);
  });

  it("a viewer sees no Move to and cannot drag", () => {
    setup(KANBAN, { canEdit: false });
    expect(screen.queryAllByRole("button", { name: /^Move / })).toHaveLength(0);
    for (const card of screen.getAllByRole("article")) expect(card.getAttribute("draggable")).toBe("false");
  });

  it("a card in Done has no Move to and is not draggable", () => {
    setup(
      [makeInit({ status: "in_progress" }), makeInit({ id: "i-d", title: "Dunning", status: "completed" })],
      { viewType: "now_next_later", statuses: ["in_progress", "completed"] },
    );
    const card = cardIn("done", "Dunning");
    expect(card.getAttribute("draggable")).toBe("false");
    expect(within(card).queryByRole("button")).toBeNull();
    expect(moveButton("Launch billing")).toBeInTheDocument();
  });

  it("a viewer opens a card with the keyboard", () => {
    setup(KANBAN, { canEdit: false });
    expect(screen.getByRole("link", { name: "Launch billing" })).toHaveAttribute("href", "/initiatives/i-a");
    expect(screen.queryByRole("button", { name: "Move Launch billing to" })).toBeNull();
  });

  it("the Move to button names its card", () => {
    setup(KANBAN);
    expect(screen.getByRole("button", { name: "Move Launch billing to" })).toBeInTheDocument();
  });
});

describe("RoadmapBoard card and empty states", () => {
  it("kanban cards show no status stamp, now next later cards do", () => {
    setup([makeInit({ status: "in_progress" })]);
    expect(within(cardIn("in_progress", "Launch billing")).queryByText("Active")).toBeNull();
    cleanup();
    setup([makeInit({ status: "in_progress" })], { viewType: "now_next_later" });
    expect(within(cardIn("next", "Launch billing")).getByText("Active")).toHaveClass("stamp", "stamp-accent");
  });

  it("a card shows its Key Result, dates and drift tag", () => {
    setup([makeInit()], { driftIds: new Set(["i-a"]) });
    const card = cardIn("not_started", "Launch billing");
    expect(within(card).getByText("Grow revenue")).toHaveAttribute("title", "Grow revenue");
    expect(within(card).getByText("Dec 10 to Dec 20")).toBeInTheDocument();
    expect(within(card).getByText("DRIFT")).toHaveClass("stamp", "stamp-drift");
  });

  it("an empty column reads Nothing here yet for a viewer and in Done", () => {
    setup(KANBAN, { canEdit: false });
    expect(within(column("blocked")).getByText("Nothing here yet.")).toBeInTheDocument();
  });

  it("an empty column invites an editor to drop a card, but Done does not", () => {
    setup([makeInit({ status: "in_progress" })], { viewType: "now_next_later", statuses: ["in_progress", "completed"] });
    expect(within(column("now")).getByText("Nothing here yet. Drag a card in, or use its Move to menu.")).toBeInTheDocument();
    expect(within(column("done")).getByText("Nothing here yet.")).toBeInTheDocument();
  });

  it("no team swatch is drawn while the team colour is unknown", () => {
    setup([makeInit()], { teamColor: () => undefined as unknown as string });
    expect(screen.queryByTestId("board-team-swatch")).toBeNull();
  });

  it("a known team colour draws the swatch", () => {
    setup([makeInit()], { teamColor: () => "rgb(255, 0, 0)" });
    expect(screen.getByTestId("board-team-swatch")).toHaveStyle({ background: "rgb(255, 0, 0)" });
  });

  it("the board loading state shows the board's column count", () => {
    const { unmount } = renderWithProviders(<RoadmapBoardLoading viewType="kanban" />);
    expect(screen.getAllByTestId("board-loading-column")).toHaveLength(4);
    expect(screen.getByTestId("board-loading")).toHaveAttribute("aria-busy", "true");
    unmount();
    renderWithProviders(<RoadmapBoardLoading viewType="now_next_later" />);
    expect(screen.getAllByTestId("board-loading-column")).toHaveLength(3);
  });
});

describe("RoadmapBoard: cards open in the side panel", () => {
  const link = () => screen.getByRole("link", { name: "Launch billing" });

  it("a plain click opens the panel and does not navigate", () => {
    const onOpenInitiative = vi.fn();
    setup(KANBAN, { onOpenInitiative });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link().dispatchEvent(click);
    expect(onOpenInitiative).toHaveBeenCalledWith("i-a");
    expect(click.defaultPrevented).toBe(true);
  });

  it("a cmd, ctrl or shift click keeps the link's default", () => {
    const onOpenInitiative = vi.fn();
    setup(KANBAN, { onOpenInitiative });
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...mod });
      link().dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
    }
    // A middle click is an auxclick, never a click.
    fireEvent(link(), new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(onOpenInitiative).not.toHaveBeenCalled();
  });

  it("the open card has aria-current and the accent outline", () => {
    setup(KANBAN, { onOpenInitiative: vi.fn(), openInitiativeId: "i-a" });
    expect(link()).toHaveAttribute("aria-current", "true");
    const card = cardIn("not_started", "Launch billing");
    expect(card.style.outline).toBe("2px solid var(--ed-accent)");
    expect(card.style.outlineOffset).toBe("2px");
    expect(screen.getByRole("link", { name: "Billing emails" })).not.toHaveAttribute("aria-current");
  });
});

describe("fmtDays", () => {
  it("adds the years only when the two dates fall in different years", () => {
    expect(fmtDays("2026-03-02", "2026-04-10")).toEqual(["Mar 2", "Apr 10"]);
    expect(fmtDays("2026-11-27", "2027-01-03")).toEqual(["Nov 27, 2026", "Jan 3, 2027"]);
  });
});
