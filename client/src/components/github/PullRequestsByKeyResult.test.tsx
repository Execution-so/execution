import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { PullRequestItem, PullRequestList } from "@shared/github-pull-requests";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { PullRequestsByKeyResult } from "./PullRequestsByKeyResult";

const wsId = "ws-test-1";
const base = `*/api/workspaces/${wsId}/github/pull-requests`;

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: wsId } }),
}));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const pr = (over: Partial<PullRequestItem>): PullRequestItem => ({
  id: "pr-1",
  repo: "acme/app",
  number: 1,
  title: "A pull request",
  authorLogin: "dana",
  headBranch: "feat/x",
  state: "open",
  openedAt: "2026-11-01T10:00:00.000Z",
  mergedAt: null,
  keyResultId: null,
  sorted: false,
  ...over,
});

const KEY_RESULTS = [
  { id: "kr-checkout", title: "Checkout conversion reaches 4%", planId: "plan-q4", planName: "Q4 plan" },
  { id: "kr-latency", title: "Cut p95 latency to 300 ms", planId: "plan-q4", planName: "Q4 plan" },
];

const listOf = (over: Partial<PullRequestList> = {}): PullRequestList => ({
  connected: true,
  appConfigured: true,
  aiConfigured: true,
  canSort: true,
  windowDays: 30,
  pullRequests: [
    pr({ id: "pr-new-1", number: 11, title: "Speed up checkout" }),
    pr({ id: "pr-new-2", number: 12, title: "Bump dependencies" }),
    pr({ id: "pr-placed", number: 13, title: "Cache the catalog", state: "merged", keyResultId: "kr-latency", sorted: true }),
    pr({ id: "pr-aside", number: 14, title: "Fix a typo", sorted: true }),
  ],
  total: 4,
  keyResults: KEY_RESULTS,
  ...over,
});

/** What the page asked the server to write, in order. */
let puts: unknown[];
let syncCalls: number;

function serve(list: PullRequestList | (() => PullRequestList), sync: () => Response = () => HttpResponse.json({ success: true, data: { status: "fresh" } })) {
  server.use(
    http.get(base, () => HttpResponse.json({ success: true, data: typeof list === "function" ? list() : list })),
    http.post(`${base}/sync`, () => {
      syncCalls++;
      return sync();
    }),
    http.put(`${base}/key-results`, async ({ request }) => {
      const body = (await request.json()) as { assignments: unknown[] };
      puts.push(body);
      return HttpResponse.json({ success: true, data: { updated: body.assignments.length } });
    }),
  );
}

const group = (name: string) => screen.getByRole("region", { name });
const titlesIn = (name: string) =>
  within(group(name))
    .getAllByTestId("pull-request-row")
    .map((row) => within(row).getByRole("link").textContent);

beforeEach(() => {
  puts = [];
  syncCalls = 0;
  toast.mockClear();
  toast.error.mockClear();
  toast.success.mockClear();
});

describe("PullRequestsByKeyResult", () => {
  it("renders nothing, and leaves GitHub alone, until GitHub is connected", async () => {
    let listed = false;
    serve(() => {
      listed = true;
      return listOf({ connected: false, pullRequests: [], total: 0, keyResults: [] });
    });
    const { container } = renderWithProviders(<PullRequestsByKeyResult />);
    await waitFor(() => expect(listed).toBe(true));
    expect(container).toBeEmptyDOMElement();
    expect(syncCalls).toBe(0);
  });

  it("groups pull requests: new ones first, then under their Key Result, then the ones set aside", async () => {
    serve(listOf());
    renderWithProviders(<PullRequestsByKeyResult />);

    expect(await screen.findByRole("heading", { name: "By Key Result" })).toBeInTheDocument();
    expect(titlesIn("New")).toEqual(["Speed up checkout", "Bump dependencies"]);
    expect(titlesIn("Cut p95 latency to 300 ms")).toEqual(["Cache the catalog"]);
    expect(titlesIn("Not tied to a Key Result")).toEqual(["Fix a typo"]);
    // A Key Result with no pull requests gets no empty heading.
    expect(screen.queryByRole("region", { name: "Checkout conversion reaches 4%" })).not.toBeInTheDocument();

    const regions = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")).filter(Boolean);
    expect(regions).toEqual(["New", "Cut p95 latency to 300 ms", "Not tied to a Key Result"]);

    expect(screen.getByText("Merged or active in the last 30 days. 4 pull requests.")).toBeInTheDocument();
    const placed = within(group("Cut p95 latency to 300 ms")).getByTestId("pull-request-row");
    expect(within(placed).getByText("Merged")).toBeInTheDocument();
    expect(within(placed).getByRole("link", { name: "Cache the catalog" })).toHaveAttribute(
      "href",
      "https://github.com/acme/app/pull/13",
    );
    expect(within(placed).getByText("acme/app #13 · dana · feat/x")).toBeInTheDocument();
    // The select shows where each row sits.
    expect(within(placed).getByLabelText("Key Result")).toHaveValue("kr-latency");
    expect(within(group("Not tied to a Key Result")).getByLabelText("Key Result")).toHaveValue("none");
    expect(within(group("New")).getAllByLabelText("Key Result")[0]).toHaveValue("");
  });

  it("reads GitHub when it opens, and shows what the read brought in", async () => {
    let afterSync = false;
    serve(
      () => (afterSync ? listOf({ pullRequests: [pr({ id: "pr-fresh", title: "Just opened" })], total: 1 }) : listOf({ pullRequests: [], total: 0 })),
      () => {
        afterSync = true;
        return HttpResponse.json({ success: true, data: { status: "synced", count: 1 } });
      },
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByRole("link", { name: "Just opened" })).toBeInTheDocument();
    expect(syncCalls).toBe(1);
  });

  it("Refresh reads GitHub again", async () => {
    serve(listOf());
    renderWithProviders(<PullRequestsByKeyResult />);
    const refresh = await screen.findByRole("button", { name: "Refresh" });
    await waitFor(() => expect(syncCalls).toBe(1));
    await userEvent.click(refresh);
    await waitFor(() => expect(syncCalls).toBe(2));
  });

  it("keeps the stored list and says so when GitHub cannot be read", async () => {
    serve(listOf(), () => HttpResponse.json({ success: false, error: "Could not read pull requests from GitHub" }, { status: 502 }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByRole("alert")).toHaveTextContent("GitHub could not be read just now");
    expect(titlesIn("New")).toEqual(["Speed up checkout", "Bump dependencies"]);
  });

  it("places a pull request at once when a Key Result is chosen on its row", async () => {
    serve(listOf());
    renderWithProviders(<PullRequestsByKeyResult />);
    const row = (await screen.findAllByTestId("pull-request-row"))[0];
    const select = within(row).getByLabelText("Key Result");
    // Key Results are grouped by plan in the select.
    expect(within(select).getByRole("group", { name: "Q4 plan" })).toBeInTheDocument();

    await userEvent.selectOptions(select, "kr-checkout");
    await waitFor(() =>
      expect(puts).toEqual([{ assignments: [{ pullRequestId: "pr-new-1", keyResultId: "kr-checkout" }] }]),
    );
  });

  it("moves the row under its Key Result once the server has it", async () => {
    // The list answers with whatever has been written so far, the way the server does.
    serve(() =>
      listOf({
        pullRequests: [
          pr({ id: "pr-new-1", number: 11, title: "Speed up checkout", ...(puts.length > 0 ? { keyResultId: "kr-checkout", sorted: true } : {}) }),
        ],
        total: 1,
      }),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    const row = await screen.findByTestId("pull-request-row");
    await userEvent.selectOptions(within(row).getByLabelText("Key Result"), "kr-checkout");
    await waitFor(() => expect(titlesIn("Checkout conversion reaches 4%")).toEqual(["Speed up checkout"]));
    expect(screen.queryByRole("region", { name: "New" })).not.toBeInTheDocument();
  });

  it("sets a pull request aside when 'Not tied to a Key Result' is chosen", async () => {
    serve(listOf());
    renderWithProviders(<PullRequestsByKeyResult />);
    const row = (await screen.findAllByTestId("pull-request-row"))[1];
    await userEvent.selectOptions(within(row).getByLabelText("Key Result"), "none");
    await waitFor(() => expect(puts).toEqual([{ assignments: [{ pullRequestId: "pr-new-2", keyResultId: null }] }]));
  });

  it("shows Pace's sort as a preview and writes nothing until it is saved", async () => {
    serve(listOf());
    server.use(
      http.post(`${base}/suggest`, () =>
        HttpResponse.json({
          success: true,
          data: { asked: 2, unread: 0, suggestions: [{ pullRequestId: "pr-new-1", keyResultId: "kr-checkout", confidence: 0.9 }] },
        }),
      ),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));

    const preview = await screen.findByTestId("pull-requests-preview");
    expect(preview).toHaveTextContent("I would place 1 of 2 new pull requests");
    expect(preview).not.toHaveTextContent("still unread");
    // The proposed one moves under its Key Result, marked; the other stays new.
    expect(titlesIn("Checkout conversion reaches 4%")).toEqual(["Speed up checkout"]);
    expect(within(group("Checkout conversion reaches 4%")).getByText("Proposed")).toBeInTheDocument();
    expect(titlesIn("New")).toEqual(["Bump dependencies"]);
    expect(puts).toEqual([]);

    await userEvent.click(within(preview).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(puts).toEqual([{ assignments: [{ pullRequestId: "pr-new-1", keyResultId: "kr-checkout" }] }]),
    );
    await waitFor(() => expect(screen.queryByTestId("pull-requests-preview")).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith("Pull request placed.");
  });

  it("says how many pull requests Pace has not read yet when there are more than one batch", async () => {
    serve(listOf());
    server.use(
      http.post(`${base}/suggest`, () =>
        HttpResponse.json({
          success: true,
          data: { asked: 2, unread: 54, suggestions: [{ pullRequestId: "pr-new-1", keyResultId: "kr-checkout", confidence: 0.9 }] },
        }),
      ),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));
    expect(await screen.findByTestId("pull-requests-preview")).toHaveTextContent(
      "I read 2 at a time, so 54 more are still unread. Ask again after you save.",
    );
  });

  it("Discard drops Pace's preview and writes nothing", async () => {
    serve(listOf());
    server.use(
      http.post(`${base}/suggest`, () =>
        HttpResponse.json({
          success: true,
          data: { asked: 2, unread: 0, suggestions: [{ pullRequestId: "pr-new-1", keyResultId: "kr-checkout", confidence: 0.9 }] },
        }),
      ),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));
    const preview = await screen.findByTestId("pull-requests-preview");
    await userEvent.click(within(preview).getByRole("button", { name: "Discard" }));

    expect(screen.queryByTestId("pull-requests-preview")).not.toBeInTheDocument();
    expect(titlesIn("New")).toEqual(["Speed up checkout", "Bump dependencies"]);
    expect(puts).toEqual([]);
  });

  it("a person's own choice on a proposed row replaces Pace's and saves only that row", async () => {
    serve(listOf());
    server.use(
      http.post(`${base}/suggest`, () =>
        HttpResponse.json({
          success: true,
          data: {
            asked: 2,
            unread: 0,
            suggestions: [
              { pullRequestId: "pr-new-1", keyResultId: "kr-checkout", confidence: 0.9 },
              { pullRequestId: "pr-new-2", keyResultId: "kr-checkout", confidence: 0.7 },
            ],
          },
        }),
      ),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));
    await screen.findByTestId("pull-requests-preview");

    const rows = within(group("Checkout conversion reaches 4%")).getAllByTestId("pull-request-row");
    await userEvent.selectOptions(within(rows[1]).getByLabelText("Key Result"), "kr-latency");
    await waitFor(() =>
      expect(puts).toEqual([{ assignments: [{ pullRequestId: "pr-new-2", keyResultId: "kr-latency" }] }]),
    );
    // The other proposal is still only a proposal.
    expect(screen.getByTestId("pull-requests-preview")).toHaveTextContent("I would place 1 of 2 new pull requests");
  });

  it("drops a proposal for a pull request someone else placed in the meantime", async () => {
    let placedElsewhere = false;
    serve(
      () =>
        listOf({
          pullRequests: [
            pr({ id: "pr-new-1", number: 11, title: "Speed up checkout", ...(placedElsewhere ? { keyResultId: "kr-latency", sorted: true } : {}) }),
            pr({ id: "pr-new-2", number: 12, title: "Bump dependencies" }),
          ],
          total: 2,
        }),
      () => HttpResponse.json({ success: true, data: placedElsewhere ? { status: "synced", count: 2 } : { status: "fresh" } }),
    );
    server.use(
      http.post(`${base}/suggest`, () =>
        HttpResponse.json({
          success: true,
          data: {
            asked: 2,
            unread: 0,
            suggestions: [
              { pullRequestId: "pr-new-1", keyResultId: "kr-checkout", confidence: 0.9 },
              { pullRequestId: "pr-new-2", keyResultId: "kr-checkout", confidence: 0.8 },
            ],
          },
        }),
      ),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));
    expect(await screen.findByTestId("pull-requests-preview")).toHaveTextContent("I would place 2 of 2");

    placedElsewhere = true;
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    // Their choice shows, unmarked, and Pace's proposal for that row is gone.
    await waitFor(() => expect(titlesIn("Cut p95 latency to 300 ms")).toEqual(["Speed up checkout"]));
    expect(within(group("Cut p95 latency to 300 ms")).queryByText("Proposed")).not.toBeInTheDocument();
    const preview = screen.getByTestId("pull-requests-preview");
    expect(preview).toHaveTextContent("I would place 1 of 2");

    await userEvent.click(within(preview).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(puts).toEqual([{ assignments: [{ pullRequestId: "pr-new-2", keyResultId: "kr-checkout" }] }]),
    );
  });

  it("says what Pace found when it proposes nothing", async () => {
    serve(listOf());
    server.use(
      http.post(`${base}/suggest`, () => HttpResponse.json({ success: true, data: { asked: 2, unread: 0, suggestions: [] } })),
    );
    renderWithProviders(<PullRequestsByKeyResult />);
    await userEvent.click(await screen.findByRole("button", { name: "Ask Pace to sort" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        "I found no clear match for the 2 new pull requests, so I left them where they are.",
      ),
    );
    expect(screen.queryByTestId("pull-requests-preview")).not.toBeInTheDocument();
  });

  it("offers sorting by hand only when the server has no AI key", async () => {
    serve(listOf({ aiConfigured: false }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByText(/once this server has an AI key/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask Pace to sort" })).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Key Result").length).toBe(4);
  });

  it("shows a viewer the list with nothing to change", async () => {
    serve(listOf({ canSort: false }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByRole("link", { name: "Speed up checkout" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Key Result")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask Pace to sort" })).not.toBeInTheDocument();
    // Reading is theirs: the button is back under its own name once the opening read ends.
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("says what will show up when there are no pull requests yet", async () => {
    serve(listOf({ pullRequests: [], total: 0 }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByText(/Pull requests your team opened or merged in the last 30 days show up here/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask Pace to sort" })).not.toBeInTheDocument();
  });

  it("points to Plans when there is no Key Result to sort into", async () => {
    serve(listOf({ keyResults: [], pullRequests: [pr({ id: "pr-new-1", title: "Speed up checkout" })], total: 1 }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByRole("link", { name: "Open Plans" })).toHaveAttribute("href", "/plans");
  });

  it("says how many are shown when the window holds more than the page", async () => {
    serve(listOf({ total: 250 }));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByText(/Showing the newest 4 of 250\./)).toBeInTheDocument();
  });

  it("says so when the list cannot be loaded", async () => {
    server.use(http.get(base, () => HttpResponse.json({ success: false, error: "boom" }, { status: 500 })));
    renderWithProviders(<PullRequestsByKeyResult />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Pull requests could not be loaded");
  });

  // The share link (ShareReport.test.tsx covers the dialog).
  // fails_when=someone the server would refuse is offered a link, or the page asks for links nobody opened
  it("offers Share to someone who can sort, and asks for no links until it is pressed", async () => {
    let asked = 0;
    server.use(
      http.get(`${base}/shares`, () => {
        asked++;
        return HttpResponse.json({ success: true, data: [] });
      }),
    );
    serve(listOf());
    renderWithProviders(<PullRequestsByKeyResult />);
    const share = await screen.findByRole("button", { name: "Share" });
    expect(asked).toBe(0);
    await userEvent.click(share);
    expect(await screen.findByRole("dialog")).toHaveTextContent("Share this report");
    await waitFor(() => expect(asked).toBe(1));
  });

  it("offers a viewer no Share", async () => {
    serve(listOf({ canSort: false }));
    renderWithProviders(<PullRequestsByKeyResult />);
    await screen.findAllByTestId("pull-request-row");
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  });

  it("offers no Share while there is no pull request to show", async () => {
    serve(listOf({ pullRequests: [], total: 0 }));
    renderWithProviders(<PullRequestsByKeyResult />);
    await screen.findByTestId("pull-requests-by-key-result");
    // Refresh is there, so the header has rendered: Share is what is missing.
    expect(await screen.findByRole("button", { name: /Refresh/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  });
});
