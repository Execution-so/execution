import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { PublicRoadmap } from "@shared/shared-roadmap";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { roadmapCopy } from "@/lib/copy/roadmap";
import SharedRoadmap from "./SharedRoadmap";

const copy = roadmapCopy.shared;
const TOKEN = "tok_Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZg";

const init = (key: string, title: string, over: Record<string, unknown> = {}) => ({
  key,
  title,
  status: "in_progress",
  startDate: "2026-03-01",
  endDate: "2026-06-30",
  team: null,
  progress: 40,
  keyResultTitle: "Grow revenue",
  ...over,
});

const TIMELINE: PublicRoadmap = {
  status: "ok",
  workspaceName: "Northwind",
  name: "Board review",
  colorBy: "status",
  teams: [],
  viewType: "timeline",
  groupBy: "key_result",
  zoom: "month",
  rows: [
    { title: "Grow revenue", qualifier: "Q2 plan", team: null, initiatives: [init("i0", "Launch pricing"), init("i1", "Fix checkout", { status: "blocked", progress: 10 })] },
  ],
  dependencies: [{ from: "i0", to: "i1" }],
};

const KANBAN: PublicRoadmap = {
  status: "ok",
  workspaceName: "Northwind",
  name: "Team board",
  colorBy: "status",
  teams: [],
  viewType: "kanban",
  statuses: undefined,
  cards: [init("i0", "Launch pricing"), init("i1", "Fix checkout", { status: "blocked" })],
};

// The row title sits in the left cell and again in the bar; the cell is the visible one.
const CELL = { selector: "[data-testid='row-title-cell'] span" };
let seen: string[];
function serve(answer: () => Response) {
  server.use(
    http.all("*/api/*", ({ request }) => {
      seen.push(`${request.method} ${new URL(request.url).pathname}`);
      return undefined;
    }),
    http.post("*/api/shared-roadmaps/read", () => answer()),
  );
}
const opens = (d: PublicRoadmap) => () => HttpResponse.json({ success: true, data: d });
const noLink = () => HttpResponse.json({ success: false, error: "This link does not open a roadmap" }, { status: 404 });

beforeEach(() => {
  seen = [];
  window.location.hash = `#${TOKEN}`;
});
afterEach(() => {
  window.location.hash = "";
});

describe("SharedRoadmap", () => {
  it("a timeline roadmap shows its rows and initiative titles", async () => {
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Board review");
    expect(screen.getByText("Launch pricing", CELL)).toBeInTheDocument();
    expect(screen.getByText("Fix checkout", CELL)).toBeInTheDocument();
    expect(screen.getByTestId("row-title")).toHaveTextContent("Grow revenue (Q2 plan) · 2");
    expect(screen.getByText(copy.readOnly)).toBeInTheDocument();
    expect(document.title).toContain("Board review");
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute("content")).toMatch(/^Shared roadmap \|/);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toMatch(/\/shared-roadmap$/);
  });

  it("the timeline renders one list per row, each named by its row title", async () => {
    const two = { ...TIMELINE, rows: [TIMELINE.rows[0], { title: "Cut churn", qualifier: null, team: null, initiatives: [init("i2", "Win back users")] }] } as PublicRoadmap;
    serve(opens(two));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Win back users", CELL);
    const lists = screen.getAllByRole("list", { name: /Grow revenue|Cut churn/ });
    expect(lists).toHaveLength(2);
    expect(within(lists[0]).getAllByRole("listitem")).toHaveLength(2);
    expect(lists[0]).toHaveAccessibleName("Grow revenue (Q2 plan) · 2");
    expect(within(lists[1]).getAllByRole("listitem")).toHaveLength(1);
    expect(lists[1]).toHaveAccessibleName("Cut churn · 1");
  });

  it("no edit control renders", async () => {
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    expect(screen.queryByText(/Add initiative/)).toBeNull();
    expect(screen.queryByText(/Configure/)).toBeNull();
    expect(screen.queryByRole("button", { name: "+" })).toBeNull();
    expect(screen.queryByRole("link", { name: /pricing|checkout/i })).toBeNull();
    fireEvent.contextMenu(screen.getByText("Launch pricing", CELL));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a Kanban roadmap shows its columns", async () => {
    serve(opens(KANBAN));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing");
    expect(screen.getByText("Fix checkout")).toBeInTheDocument();
    expect(screen.getAllByTestId("board-column")).toHaveLength(4);
  });

  it("an unavailable roadmap shows the not-available line and no rows", async () => {
    serve(opens({ status: "unavailable", workspaceName: "Northwind", name: "Board review" }));
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByText(copy.unavailable)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Board review");
    expect(screen.queryByTestId("timeline-grid")).toBeNull();
  });

  it("a 404 shows the link-does-not-open line", async () => {
    serve(noLink);
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(copy.gone.title);
    expect(screen.getByText(copy.gone.text)).toBeInTheDocument();
  });

  it("no token shows the link-does-not-open line", async () => {
    window.location.hash = "";
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(copy.gone.title);
  });

  it("a 500 shows the could-not-be-read alert and Try again refetches", async () => {
    let calls = 0;
    serve(() => {
      calls += 1;
      return calls === 1 ? HttpResponse.json({ success: false }, { status: 500 }) : HttpResponse.json({ success: true, data: TIMELINE });
    });
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.failed);
    await userEvent.click(screen.getByRole("button", { name: copy.retry }));
    expect(await screen.findByText("Launch pricing", CELL)).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("Try again shows the loading line, not the alert, until the answer", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.use(
      http.post("*/api/shared-roadmaps/read", async () => {
        calls += 1;
        if (calls === 1) return HttpResponse.json({ success: false }, { status: 500 });
        await gate;
        return HttpResponse.json({ success: true, data: TIMELINE });
      }),
    );
    renderWithProviders(<SharedRoadmap />);
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: copy.retry }));
    expect(await screen.findByText(copy.loading)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    release();
    expect(await screen.findByText("Launch pricing", CELL)).toBeInTheDocument();
  });

  it("no eyebrow shows when the workspace name is null", async () => {
    serve(opens({ ...TIMELINE, workspaceName: null } as PublicRoadmap));
    const { container } = renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    expect(container.querySelector(".eyebrow")).toBeNull();
  });

  it("each initiative row shows its title, status and dates in the left cell", async () => {
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Fix checkout", CELL);
    const cell = screen.getAllByTestId("row-title-cell")[1];
    expect(cell).toHaveAttribute("aria-hidden", "true");
    expect(cell).toHaveTextContent("Fix checkout");
    expect(cell).toHaveTextContent("Blocked");
    expect(cell).toHaveTextContent("1 Mar 2026");
  });

  it("a roadmap with zero shown initiatives shows the nothing-right-now line and no grid", async () => {
    serve(opens({ ...TIMELINE, rows: [] } as PublicRoadmap));
    renderWithProviders(<SharedRoadmap />);
    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
    expect(screen.queryByTestId("timeline-grid")).toBeNull();
  });

  it("each bar has the screen reader text with title, status, dates and Key Result", async () => {
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    expect(
      screen.getByText("Launch pricing, Active, 1 Mar 2026 to 30 Jun 2026, serves: Grow revenue"),
    ).toHaveClass("sr-only");
    expect(screen.getByText("Fix checkout, Blocked, 1 Mar 2026 to 30 Jun 2026, serves: Grow revenue")).toBeInTheDocument();
  });

  it("progress null shows no percent anywhere", async () => {
    serve(opens({ ...TIMELINE, rows: [{ ...TIMELINE.rows, title: "All initiatives", qualifier: null, team: null, initiatives: [init("i0", "Launch pricing", { progress: null })] }] } as unknown as PublicRoadmap));
    const { container } = renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    expect(container.textContent).not.toMatch(/%/);
    expect(container.querySelector("[title*='%']")).toBeNull();
  });

  it("the page sends no request but POST /api/shared-roadmaps/read", async () => {
    serve(opens(TIMELINE));
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    expect(seen).toEqual(["POST /api/shared-roadmaps/read"]);
  });

  it("a hash change reads the new token", async () => {
    const tokens: string[] = [];
    server.use(
      http.post("*/api/shared-roadmaps/read", async ({ request }) => {
        tokens.push(((await request.json()) as { token: string }).token);
        return HttpResponse.json({ success: true, data: TIMELINE });
      }),
    );
    renderWithProviders(<SharedRoadmap />);
    await screen.findByText("Launch pricing", CELL);
    act(() => {
      window.location.hash = "#another_token_value_0123456789";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await waitFor(() => expect(tokens).toEqual([TOKEN, "another_token_value_0123456789"]));
  });
});
