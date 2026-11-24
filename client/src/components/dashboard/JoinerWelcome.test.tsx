// The joiner's welcome card on Momentum (spec joiner-onboarding 3.A). Every
// copy function is asserted here: the copy guard walks string leaves only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, waitFor } from "@/test/test-utils";
import { PaceContext } from "@/layouts/pace-context";
import { momentumCopy } from "@/lib/copy/momentum";
import type { JoinerWelcome as Welcome, JoinerWelcomeKeyResult } from "@shared/joiner-welcome";
import { JoinerWelcome } from "./JoinerWelcome";

const copy = momentumCopy.joined;

const pace = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/use-pace-enabled", () => ({ usePaceEnabled: () => pace.enabled }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const kr = (n: number): JoinerWelcomeKeyResult => ({
  id: `kr-${n}`,
  title: `Key Result ${n}`,
  planId: `plan-${n}`,
  planName: `Plan ${n}`,
  status: n === 1 ? "at_risk" : "on_track",
});

const card = (over: Partial<Extract<Welcome, { show: true }>> = {}): Welcome => ({
  show: true,
  role: "editor",
  workspaceName: "Northwind",
  invitedBy: "Ada Admin",
  teams: ["Design"],
  keyResultCount: 1,
  keyResults: [kr(1)],
  ...over,
});

function show(welcome: Welcome, workspaceId = "ws-1") {
  server.use(
    http.get(`*/api/workspaces/${workspaceId}/me/welcome`, () => HttpResponse.json({ success: true, data: welcome })),
  );
  return renderWithProviders(
    <PaceContext.Provider value={{ openChat: vi.fn() }}>
      <JoinerWelcome workspaceId={workspaceId} firstName="Lee" />
    </PaceContext.Provider>,
  );
}

beforeEach(() => {
  pace.enabled = true;
  window.localStorage.clear();
});

describe("JoinerWelcome", () => {
  it("welcomes the owner of one Key Result, names who added them, and opens its plan", async () => {
    show(card());
    expect(await screen.findByRole("heading", { name: copy.heading("Northwind", "Lee") })).toBeInTheDocument();
    expect(screen.getByText(copy.stamp)).toBeInTheDocument();
    expect(screen.getByText(copy.addedBy("Ada Admin", ["Design"]))).toBeInTheDocument();
    expect(copy.addedBy("Ada Admin", ["Design"])).toBe("Ada Admin added you to the Design team.");
    expect(screen.getByText(copy.ownsOne)).toBeInTheDocument();
    expect(screen.getByText("Key Result 1")).toBeInTheDocument();
    expect(screen.getByText(copy.row("Plan 1", "At Risk"))).toBeInTheDocument();
    expect(copy.row("Plan 1", "At Risk")).toBe("Plan 1 · At Risk");
    expect(screen.getByRole("link", { name: copy.openPlan("Plan 1") })).toHaveAttribute("href", "/plans/plan-1");
    expect(copy.openPlan("Plan 1")).toBe("Open Plan 1");
    expect(screen.getByTestId("joiner-welcome")).toHaveClass("pacecard");
  });

  it("lists three of several Key Results and says how many more there are", async () => {
    show(card({ keyResultCount: 4, keyResults: [kr(1), kr(2), kr(3)] }));
    expect(await screen.findByText(copy.ownsMany(4))).toBeInTheDocument();
    expect(copy.ownsMany(4)).toBe(
      "You own 4 Key Results here. Each one moves when you check in. Want to start with the first?",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("And 1 more in Plans.")).toBeInTheDocument();
    expect(copy.more(1)).toBe("And 1 more in Plans.");
    expect(screen.getByRole("link", { name: copy.openPlan("Plan 1") })).toBeInTheDocument();
  });

  it("points someone who owns nothing at Plans", async () => {
    show(card({ keyResultCount: 0, keyResults: [] }));
    expect(await screen.findByText(copy.ownsNone)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.openPlans })).toHaveAttribute("href", "/plans");
  });

  it("points a viewer at Plans too: a check-in takes an editor", async () => {
    show(card({ role: "viewer", keyResultCount: 2, keyResults: [kr(1), kr(2)] }));
    expect(await screen.findByText(copy.ownsNone)).toBeInTheDocument();
    expect(screen.queryByText(copy.ownsMany(2))).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.openPlans })).toBeInTheDocument();
  });

  it("words the team line with no inviter, with several teams, and leaves it out with none", async () => {
    expect(copy.onTeams(["Design"])).toBe("You're on the Design team.");
    expect(copy.onTeams(["Design", "Growth"])).toBe("You're on the Design and Growth teams.");
    expect(copy.addedBy("Ada", ["Design", "Growth", "Ops"])).toBe("Ada added you to the Design, Growth and Ops teams.");

    const { unmount } = show(card({ invitedBy: null, teams: ["Design", "Growth"] }));
    expect(await screen.findByText(copy.onTeams(["Design", "Growth"]))).toBeInTheDocument();
    unmount();

    show(card({ teams: [] }), "ws-none");
    await screen.findByText(copy.ownsOne);
    expect(screen.queryByText(/added you|You're on/)).not.toBeInTheDocument();
  });

  it("offers Ask Pace only while Pace is on for the workspace", async () => {
    const { unmount } = show(card());
    expect(await screen.findByTestId("ask-pace-button")).toBeInTheDocument();
    unmount();

    pace.enabled = false;
    show(card(), "ws-off");
    await screen.findByText(copy.ownsOne);
    expect(screen.queryByTestId("ask-pace-button")).not.toBeInTheDocument();
  });

  it("goes away on Not now, for this workspace only", async () => {
    const { unmount } = show(card());
    await userEvent.click(await screen.findByRole("button", { name: copy.notNow }));
    expect(screen.queryByTestId("joiner-welcome")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("momentumJoinedDismissed:ws-1")).toBe("1");
    unmount();

    show(card(), "ws-2");
    expect(await screen.findByTestId("joiner-welcome")).toBeInTheDocument();
  });

  it("renders nothing when the server says not to show it", async () => {
    let answered = false;
    server.use(
      http.get("*/api/workspaces/ws-1/me/welcome", () => {
        answered = true;
        return HttpResponse.json({ success: true, data: { show: false } });
      }),
    );
    renderWithProviders(
      <PaceContext.Provider value={{ openChat: vi.fn() }}>
        <JoinerWelcome workspaceId="ws-1" firstName="Lee" />
      </PaceContext.Provider>,
    );
    await waitFor(() => expect(answered).toBe(true));
    expect(screen.queryByTestId("joiner-welcome")).not.toBeInTheDocument();
  });
});
