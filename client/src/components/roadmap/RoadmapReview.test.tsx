import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { PaceContext } from "@/layouts/pace-context";
import { ReviewButton } from "./RoadmapReview";
import type { RoadmapReview } from "@shared/roadmap-review";

const workspace = vi.hoisted(() => ({ id: "ws", paceEnabled: true, locked: false }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ currentWorkspace: workspace }) }));
vi.mock("@/edition", async (original) => ({
  ...(await original<typeof import("@/edition")>()),
  useWorkspaceLocked: () => workspace.locked,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const url = "/api/workspaces/ws/roadmaps/workspace/review";
const data: RoadmapReview = {
  asOf: "2026-10-01T00:00:00Z",
  work: [
    {
      id: "i",
      title: "Delivery",
      startDate: "2026-08-10",
      endDate: "2026-09-30",
      status: "completed",
      link: "https://private.example",
      source: null,
      sync: null,
    },
  ],
  neighbors: [],
  edges: [],
  changes: [],
  moreHistory: false,
  tasks: [
    { id: "t", key: "ENG-1", title: "Deploy", status: "done", initiativeId: "i", completedAt: "2026-09-29T12:00:00Z" },
  ],
  pulls: [],
  outcomes: [
    {
      id: "g",
      planId: "p",
      title: "Response time",
      baseline: "12",
      current: "5",
      target: "3",
      unit: "minutes",
      source: "manual",
      initiativeIds: ["i"],
      measurements: [{ at: "2026-09-20T15:00:00Z", value: "5" }],
    },
  ],
};
const openChat = vi.fn();
const reads = vi.fn();
function setup(canEdit = false) {
  const user = userEvent.setup();
  renderWithProviders(
    <PaceContext.Provider value={{ openChat }}>
      <ReviewButton ws="ws" name="All" ids={["i", "i"]} roadmapId="r" canEdit={canEdit} />
    </PaceContext.Provider>,
  );
  return user;
}
const button = (name: string) => screen.getByRole("button", { name });
const tab = (name: string) => screen.findByRole("tab", { name });

describe("Roadmap review", () => {
  beforeEach(() => {
    workspace.paceEnabled = true;
    workspace.locked = false;
    reads.mockClear();
    openChat.mockClear();
    server.use(
      http.post(url, async ({ request }) => {
        reads(await request.json());
        return HttpResponse.json({ data });
      }),
    );
  });
  it("loads on demand and only sends the preview on explicit confirmation", async () => {
    const user = setup();
    expect(reads).not.toHaveBeenCalled();
    await user.click(button("Review roadmap"));
    await user.click(await screen.findByText("Ask Pace for a briefing"));
    expect(reads).toHaveBeenCalledWith({ initiativeIds: ["i"], roadmapId: "r", planning: false, days: 30 });
    expect(openChat).not.toHaveBeenCalled();
    await user.click(button("Send to Pace"));
    expect(openChat).toHaveBeenCalledTimes(1);
    expect(openChat.mock.calls[0][0]).toContain("Response time");
    expect(openChat.mock.calls[0][0]).not.toContain("private.example");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("sends the exact planning preview and uses the singular history label", async () => {
    const user = userEvent.setup();
    const idea = {
      id: "private-id",
      kind: "idea",
      title: "One idea",
      horizon: "Now",
      reason: "private reason",
    } as const;
    const changes = [
      {
        id: "event",
        planningItemId: idea.id,
        actor: "private actor",
        at: data.asOf,
        action: "Added to plan",
        subject: idea.title,
        detail: "Now #1",
      },
    ];
    server.use(
      http.post(url, () => HttpResponse.json({ data: { ...data, changes, work: [], tasks: [], outcomes: [] } })),
    );
    renderWithProviders(
      <PaceContext.Provider value={{ openChat }}>
        <ReviewButton ws="ws" name="Planning" ids={[]} planning={[idea]} canEdit />
      </PaceContext.Provider>,
    );
    await user.click(button("Review roadmap"));
    expect(await screen.findByRole("button", { name: "1 change · 30d" })).toBeVisible();
    await user.click(screen.getByText("Ask Pace for a briefing"));
    const preview = screen.getByText(/built-in Execution.so Roadmap/).textContent;
    expect(preview).toContain("Unscheduled ideas 1");
    expect(preview).not.toContain("private");
    await user.click(button("Send to Pace"));
    expect(openChat).toHaveBeenCalledWith(preview);
  });
  it("works without Pace and stays read-only for a viewer", async () => {
    workspace.paceEnabled = false;
    const user = setup();
    await user.click(button("Review roadmap"));
    const outcomes = await tab("Key Results");
    expect(screen.queryByText("Ask Pace for a briefing")).toBeNull();
    await user.click(outcomes);
    expect(screen.getByText(/No shared check-in since then/)).toBeVisible();
    expect(screen.queryByText("Record check-in")).toBeNull();
  });
  it("shows one reminder when a completed task has no subsequent measurement", async () => {
    server.use(
      http.post(url, () =>
        HttpResponse.json({
          data: {
            ...data,
            outcomes: [{ ...data.outcomes[0], measurements: [] }],
          },
        }),
      ),
    );
    const user = setup();
    await user.click(button("Review roadmap"));
    await user.click(await tab("Key Results"));
    expect(screen.getByText(/No shared check-in since then/)).toBeVisible();
    expect(screen.queryByText("No shared check-ins yet.")).toBeNull();
  });
  it("keeps the review readable in locked workspaces without offering sends or check-ins", async () => {
    workspace.locked = true;
    const user = setup(true);
    await user.click(button("Review roadmap"));
    const results = await tab("Key Results");
    expect(screen.queryByText("Ask Pace for a briefing")).toBeNull();
    await user.click(results);
    expect(screen.getByText("Response time")).toBeVisible();
    expect(screen.queryByText("Record check-in")).toBeNull();
  });
  it("keeps a failed entry for retry and refreshes after saving", async () => {
    let writes = 0;
    server.use(
      http.post("/api/workspaces/ws/plans/p/key-results/g/checkins", async ({ request }) => {
        expect(await request.json()).toEqual({ newValue: 0 });
        return ++writes === 1
          ? HttpResponse.json({ message: "Try again" }, { status: 409 })
          : HttpResponse.json({ success: true });
      }),
    );
    const user = setup(true);
    await user.click(button("Review roadmap"));
    await user.click(await tab("Key Results"));
    await user.click(button("Record check-in"));
    await user.type(screen.getByLabelText(/New measurement/), "0");
    await user.click(button("Save check-in"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
    expect(screen.getByLabelText(/New measurement/)).toHaveValue(0);
    await user.click(button("Save check-in"));
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
    expect(writes).toBe(2);
  });
  it("recovers from unavailable evidence and protects provider-owned values", async () => {
    server.use(
      http.post(url, () =>
        HttpResponse.json({ data: { ...data, outcomes: [{ ...data.outcomes[0], source: "linear" }] } }),
      ),
    );
    server.use(http.post(url, () => HttpResponse.json({ message: "Missing" }, { status: 404 }), { once: true }));
    const user = setup(true);
    await user.click(button("Review roadmap"));
    await user.click(await screen.findByText("Try again"));
    await user.click(await tab("Key Results"));
    expect(screen.getByText("Updated through linear.")).toBeVisible();
    expect(screen.queryByText("Record check-in")).toBeNull();
  });
});
