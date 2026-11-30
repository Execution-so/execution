/**
 * /roadmap: the saved roadmaps list. no_claim: the server is MSW, so role
 * refusals and scoping belong to server/routes/roadmaps.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "wouter";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import Roadmaps from "./Roadmaps";
import { roadmapCopy } from "@/lib/copy/roadmap";
import type { SavedRoadmap } from "@shared/roadmaps";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const auth = vi.hoisted(() => ({ role: "editor" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1", role: auth.role } }),
}));

const API = "/api/workspaces/ws-1/roadmaps";
const config = { groupBy: "key_result", filters: {}, card: { owner: true, progress: true }, colorBy: "status", zoom: "month", showInactiveLanes: false } as SavedRoadmap["config"];

const rm = (f: Partial<SavedRoadmap> = {}): SavedRoadmap => ({
  id: "r1",
  name: "Q1 owners view",
  viewType: "timeline",
  config: { ...config, groupBy: "owner" },
  isBuiltIn: false,
  createdBy: { id: "u1", fullName: "Sam Lee" },
  createdAt: "2026-11-16T09:00:00.000Z",
  updatedAt: "2026-11-20T09:00:00.000Z",
  removed: { teamIds: [], ownerIds: [], planIds: [] },
  shared: false,
  ...f,
});
const builtIn = rm({ id: "default", name: "All initiatives", isBuiltIn: true, createdBy: null, config });

function list(roadmaps: SavedRoadmap[], initiativeCount = 23) {
  server.use(http.get(API, () => HttpResponse.json({ success: true, data: { roadmaps, total: roadmaps.length, initiativeCount } })));
}

const Probe = () => <div data-testid="loc">{useLocation()[0]}</div>;
const renderPage = () =>
  renderWithProviders(
    <>
      <Roadmaps />
      <Probe />
    </>,
  );

beforeEach(() => {
  auth.role = "editor";
});

describe("Roadmaps list page", () => {
  it("the roadmaps list shows Shared on a shared row", async () => {
    list([builtIn, rm({ shared: true }), rm({ id: "r2", name: "Teams" })]);
    renderPage();
    const rows = await screen.findAllByTestId("roadmap-row");
    expect(within(rows[1]).getByText(roadmapCopy.share.tag)).toBeInTheDocument();
    expect(within(rows[2]).queryByText(roadmapCopy.share.tag)).toBeNull();
  });

  // protects=the data sentence and the built-in row first; fails_when=count wrong or built-in not first
  it("shows the headline and the built-in row first", async () => {
    list([builtIn, rm(), rm({ id: "r2", name: "Teams" })]);
    renderPage();
    const rows = await screen.findAllByTestId("roadmap-row");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("3 roadmaps over 23 initiatives.");
    expect(within(rows[0]).getByText("Built in")).toBeInTheDocument();
    expect(within(rows[0]).getByText("All initiatives")).toBeInTheDocument();
    for (const h of ["Name", "View", "Grouped by", "Created by", "Updated"]) {
      expect(screen.getByRole("columnheader", { name: h })).toBeInTheDocument();
    }
    expect(within(rows[0]).getByText("-")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Sam Lee")).toBeInTheDocument();
  });

  // protects=viewer is read only; fails_when=New roadmap or a write menu entry shows
  it("shows a viewer no New roadmap and no write entries", async () => {
    auth.role = "viewer";
    list([builtIn, rm()]);
    renderPage();
    await screen.findAllByTestId("roadmap-row");
    expect(screen.queryByRole("button", { name: "New roadmap" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: roadmapCopy.rowMenu.open })).not.toBeInTheDocument();
  });

  // protects=delete asks first, then sends DELETE; built-in cannot be deleted
  it("deletes a roadmap after confirming, and never offers delete on the built-in row", async () => {
    let rows = [builtIn, rm()];
    server.use(
      http.get(API, () => HttpResponse.json({ success: true, data: { roadmaps: rows, total: rows.length, initiativeCount: 5 } })),
      http.delete(`${API}/r1`, () => {
        rows = [builtIn];
        return HttpResponse.json({ success: true });
      }),
    );
    const user = userEvent.setup();
    renderPage();
    const all = await screen.findAllByTestId("roadmap-row");
    await user.click(within(all[0]).getByRole("button", { name: roadmapCopy.rowMenu.open }));
    expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(within(all[1]).getByRole("button", { name: roadmapCopy.rowMenu.open }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText("Delete Q1 owners view?")).toBeInTheDocument();
    expect(screen.getByText("The initiatives stay. Only this view goes.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getAllByTestId("roadmap-row")).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  // protects=duplicate calls the API and lands on the copy
  it("duplicates and navigates to the new roadmap", async () => {
    list([builtIn, rm()]);
    server.use(http.post(`${API}/r1/duplicate`, () => HttpResponse.json({ success: true, data: rm({ id: "r9" }) }, { status: 201 })));
    const user = userEvent.setup();
    renderPage();
    const all = await screen.findAllByTestId("roadmap-row");
    await user.click(within(all[1]).getByRole("button", { name: roadmapCopy.rowMenu.open }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("/roadmap/r9"));
  });

  // protects=D4 load failure; fails_when=the table shows or no retry
  it("shows an error with a retry when the list fails", async () => {
    server.use(http.get(API, () => HttpResponse.json({ success: false }, { status: 500 })));
    renderPage();
    expect(await screen.findByText("Roadmaps did not load.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Roadmaps");
  });

  // protects=a failed Show more keeps the rows; fails_when=the table is swapped for the error
  it("keeps the loaded rows and says so when Show more fails", async () => {
    const { toast } = await import("sonner");
    const mk = (n: number) => Array.from({ length: n }, (_, i) => rm({ id: `x${i}`, name: `Roadmap ${i}` }));
    server.use(
      http.get(API, ({ request }) =>
        new URL(request.url).searchParams.get("offset") === "0"
          ? HttpResponse.json({ success: true, data: { roadmaps: mk(100), total: 120, initiativeCount: 1 } })
          : HttpResponse.json({ success: false }, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findAllByTestId("roadmap-row")).toHaveLength(100);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Roadmaps did not load."));
    expect(screen.getAllByTestId("roadmap-row")).toHaveLength(100);
    expect(screen.queryByText("Roadmaps did not load.")).not.toBeInTheDocument();
  });

  // protects=no double copy; fails_when=Duplicate can be chosen again while the first copy saves
  it("disables Duplicate while a copy is saving", async () => {
    list([builtIn, rm()]);
    server.use(http.post(`${API}/r1/duplicate`, () => new Promise(() => {})));
    const user = userEvent.setup();
    renderPage();
    const all = await screen.findAllByTestId("roadmap-row");
    await user.click(within(all[1]).getByRole("button", { name: roadmapCopy.rowMenu.open }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await user.click(within(all[1]).getByRole("button", { name: roadmapCopy.rowMenu.open }));
    expect(await screen.findByRole("menuitem", { name: "Duplicate" })).toHaveAttribute("aria-disabled", "true");
  });

  // protects=aria-busy while loading
  it("marks the table region busy while loading", async () => {
    server.use(http.get(API, async () => new Promise(() => {})));
    renderPage();
    expect(await screen.findByTestId("roadmaps-region")).toHaveAttribute("aria-busy", "true");
  });

  // protects=R5 paging; fails_when=Show more missing, wrong offset, or stays after all rows load
  it("pages with Show more", async () => {
    const mk = (from: number, n: number) => Array.from({ length: n }, (_, i) => rm({ id: `x${from + i}`, name: `Roadmap ${from + i}` }));
    const offsets: string[] = [];
    server.use(
      http.get(API, ({ request }) => {
        const offset = new URL(request.url).searchParams.get("offset") ?? "0";
        offsets.push(offset);
        return HttpResponse.json({ success: true, data: { roadmaps: offset === "0" ? mk(0, 100) : mk(100, 20), total: 120, initiativeCount: 1 } });
      }),
    );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findAllByTestId("roadmap-row")).toHaveLength(100);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByTestId("roadmap-row")).toHaveLength(120));
    expect(offsets).toContain("100");
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("has no Show more with 3 roadmaps", async () => {
    list([builtIn, rm(), rm({ id: "r2" })]);
    renderPage();
    await screen.findAllByTestId("roadmap-row");
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });
  // protects=list View column; fails_when=a board says Timeline or shows a grouping it ignores
  it("shows each roadmap's view and a dash for a board's grouping", async () => {
    list([
      builtIn,
      rm({ id: "k", name: "Board", viewType: "kanban", config: { ...config, groupBy: "none" } }),
      rm({ id: "n", name: "Horizon", viewType: "now_next_later", config: { ...config, groupBy: "team" } }),
    ]);
    renderPage();
    const rows = await screen.findAllByTestId("roadmap-row");
    const cells = (r: HTMLElement) => within(r).getAllByRole("cell").slice(1, 3).map((c) => c.textContent);
    expect(cells(rows[0])).toEqual(["Timeline", "Key Result"]);
    expect(cells(rows[1])).toEqual(["Kanban", "-"]);
    expect(cells(rows[2])).toEqual(["Now, Next, Later", "-"]);
  });
});
