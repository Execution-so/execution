import { isCloud } from "@/test/test-utils";
/**
 * Tests for PlanDetail - ?kr= query-param scroll (Task 10).
 *
 * PlanDetail depends on AppLayout (shell + auth), TopbarSlot, and several
 * data hooks. We mock at the module boundary and supply just enough MSW
 * handlers to drive the scroll effect.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import { planDetailCopy } from "@/lib/copy/planDetail";
import PlanDetail from "./PlanDetail";

// AppLayout is the full shell - replace with a pass-through.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));
vi.mock("@/layouts/pace-context", () => ({ usePace: () => ({ openChat: vi.fn() }) }));

// TopbarSlot renders via createPortal - stub to render children inline.
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => (
    <div data-testid="topbar-slot">{children}</div>
  ),
  useTopbarSlotContext: () => ({ target: null, registerSlot: () => () => {}, slotCount: 0 }),
}));

// useAuth - provide an owner workspace.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: {
      id: "ws1",
      name: "Acme",
      slug: "acme",
      avatarUrl: null,
      plan: "pro_plus",
      role: "owner",
    },
    user: { id: "u1", email: "u@example.com", fullName: "Test User", avatarUrl: null },
    accessToken: "token",
    isLoading: false,
    isAuthenticated: true,
  }),
}));

// useAssignableTeams - owner sees all teams.
vi.mock("@/hooks/use-assignable-teams", () => ({
  useAssignableTeams: () => ({ teams: [], isAdmin: true }),
}));

// PlanPredictionSummary - avoids its own data hooks.
vi.mock("@/components/dashboard/PlanPredictionSummary", () => ({
  PlanPredictionSummary: () => null,
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: getQueryFn({ on401: "returnNull" }),
      },
      mutations: { retry: false },
    },
  });
}

// Minimal plan payload with one objective containing one KR with id "abc123".
const planPayload = {
  plan: {
    id: "p1",
    name: "Q2 Plan",
    status: "active",
    timePeriodStart: "2026-01-01",
    timePeriodEnd: "2026-06-30",
    teamId: null,
    description: null,
  },
  objectives: [
    {
      id: "obj1",
      title: "Grow revenue",
      progressPercentage: 40,
      keyResults: [
        {
          id: "abc123",
          title: "Increase MRR",
          status: "on_track",
          currentValue: "40",
          target: "100",
          baseline: "0",
          unit: "%",
          progressPercentage: "40",
          measurementFrequency: "monthly",
        },
      ],
    },
  ],
};

// Default MSW handlers used by multiple tests.
function registerPlanHandler(payload = planPayload) {
  server.use(
    http.get("/api/workspaces/:wsId/plans/:planId", () =>
      HttpResponse.json({ success: true, data: payload }),
    ),
    http.get("/api/workspaces/:wsId/plans", () =>
      HttpResponse.json({ success: true, data: { plans: [] } }),
    ),
    http.get("/api/workspaces/:wsId/teams", () =>
      HttpResponse.json({ success: true, data: { teams: [] } }),
    ),
    http.get("/api/workspaces/:wsId/me/teams", () =>
      HttpResponse.json({ success: true, data: { teams: [] } }),
    ),
    http.get("/api/workspaces/:wsId/decisions", () =>
      HttpResponse.json({ decisions: [] }),
    ),
  );
}

function renderPlanDetail(path = "/plans/p1") {
  registerPlanHandler();
  const { hook } = memoryLocation({ path });
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <Router hook={hook}>
        <PlanDetail />
      </Router>
    </QueryClientProvider>,
  );
}

describe("PlanDetail - stat row + Decisions (spec 6.5, E5, G15.6)", () => {
  it.runIf(isCloud)("stat row uses the existing labels and DecisionLog stays (E5, G15.6)", async () => {
    renderPlanDetail();
    const stats = await screen.findByTestId("plan-stat-row");
    expect(within(stats).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      planDetailCopy.stats.daysLeft,
      planDetailCopy.stats.overallProgress,
      planDetailCopy.stats.krsCompleted,
      planDetailCopy.stats.objectives,
    ]);
    expect(screen.getByRole("heading", { level: 2, name: /Decisions/ })).toBeInTheDocument();
  });

  it.runIf(isCloud)("DecisionLog filter row wraps so Log Decision fits a 393px phone", async () => {
    renderPlanDetail();
    const button = await screen.findByRole("button", { name: /Log Decision/ });
    // Two w-32 selects + the button measured 424px at 393; the row must wrap.
    expect(button.parentElement).toHaveClass("flex-wrap");
  });

  // fails_when=a title is cut to its first letters on a phone again (measured
  // at 390: the fixed columns left a Key Result title about 16px, "T..")
  it("lets Key Result and objective titles wrap below md, and cuts them short only from md up", async () => {
    renderPlanDetail();
    const krTitle = within(await screen.findByTestId("plan-detail-kr-row")).getByText("Increase MRR");
    for (const title of [krTitle, screen.getByText("Grow revenue")]) {
      expect(title).toHaveClass("md:truncate");
      expect(title).not.toHaveClass("truncate");
    }
  });

  // fails_when=a desktop Key Result title gets the same width as the bar
  // (cut at 208px), or a cut title has no way to read it whole
  it("gives a desktop Key Result title most of the row, and its full text on hover", async () => {
    renderPlanDetail();
    const row = await screen.findByTestId("plan-detail-kr-row");
    expect(within(row).getByText("Increase MRR")).toHaveAttribute("title", "Increase MRR");
    expect(within(row).getAllByRole("button")[0]).toHaveClass("md:grid-cols-[24px_minmax(0,3fr)_110px_minmax(80px,1fr)_60px]");
  });

  // fails_when=the Key Result menu is hidden until hover on a touch screen,
  // where nothing hovers
  it("hides the Key Result menu until hover only where a pointer can hover", async () => {
    renderPlanDetail();
    const menu = await screen.findByRole("button", { name: "Key result menu" });
    expect(menu).not.toHaveClass("opacity-0");
    expect(menu).toHaveClass("[@media(hover:hover)]:opacity-0", "focus-visible:opacity-100");
  });
});

describe("PlanDetail - a measures only plan (the quick start's)", () => {
  function show(payload: typeof planPayload) {
    registerPlanHandler(payload);
    const { hook } = memoryLocation({ path: "/plans/p1" });
    return render(
      <QueryClientProvider client={makeQueryClient()}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
  }
  const measuresOnly = { ...planPayload, plan: { ...planPayload.plan, measuresOnly: true } };
  const statLabels = async () =>
    within(await screen.findByTestId("plan-stat-row"))
      .getAllByRole("group")
      .map((g) => g.getAttribute("aria-label"));

  it("lists the Key Results with no objectives layer", async () => {
    show(measuresOnly);
    expect(await statLabels()).toEqual([
      planDetailCopy.stats.daysLeft,
      planDetailCopy.stats.overallProgress,
      planDetailCopy.stats.krsCompleted,
    ]);
    // The row is there with nothing to expand, and the objective it hangs off is not named.
    expect(screen.getByTestId("plan-detail-kr-row")).toHaveTextContent("Increase MRR");
    expect(screen.queryByText("Grow revenue")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: planDetailCopy.actions.expandAll })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: planDetailCopy.actions.collapseAll })).not.toBeInTheDocument();
    // Both ways to grow the plan stay.
    expect(screen.getByTestId("add-objective")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: planDetailCopy.actions.addKeyResult })).toBeInTheDocument();
  });

  it("shows objectives again once the plan holds a second one, whatever the flag says", async () => {
    show({
      ...measuresOnly,
      objectives: [...planPayload.objectives, { ...planPayload.objectives[0], id: "obj2", title: "Cut churn", keyResults: [] }],
    });
    expect(await statLabels()).toHaveLength(4);
    expect(screen.getByText("Grow revenue")).toBeInTheDocument();
    expect(screen.getByText("Cut churn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: planDetailCopy.actions.expandAll })).toBeInTheDocument();
  });
});

describe("PlanDetail - a Key Result nobody has measured yet", () => {
  it("shows no baseline yet against the target, never 0 or 0%", async () => {
    const unmeasured = { ...planPayload.objectives[0].keyResults[0], baseline: null, currentValue: null, progressPercentage: "0" };
    registerPlanHandler({
      ...planPayload,
      objectives: [{ ...planPayload.objectives[0], keyResults: [unmeasured] }],
    } as unknown as typeof planPayload);
    const { hook } = memoryLocation({ path: "/plans/p1" });
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    const row = await screen.findByTestId("plan-detail-kr-row");
    expect(row).toHaveTextContent("No baseline yet / 100");
    expect(row).not.toHaveTextContent(/\b0 \//);
    expect(row).not.toHaveTextContent(/\b0%/);
  });
});

describe("PlanDetail - ?kr= query-param scroll", () => {
  const scrollIntoViewSpy = vi.fn();

  beforeEach(() => {
    scrollIntoViewSpy.mockClear();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;
  });

  it("scrolls to the matching KR when ?kr=<id> is in the URL", async () => {
    registerPlanHandler();
    const { hook } = memoryLocation({ path: "/plans/p1?kr=abc123" });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalled();
    });
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
  });

  it("no-ops when ?kr=<id> matches no KR in the plan", async () => {
    registerPlanHandler();
    const { hook } = memoryLocation({ path: "/plans/p1?kr=nonexistent" });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    // Allow effect to run after data loads.
    await new Promise((r) => setTimeout(r, 80));
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });

  it("no-ops when no ?kr= param is present", async () => {
    registerPlanHandler();
    const { hook } = memoryLocation({ path: "/plans/p1" });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });
});

// timePeriodStart/End are `date` columns ("YYYY-MM-DD"). Native `new Date(s)`
// reads them as UTC midnight, so a viewer west of UTC saw "Dec 31" for a Jan 1 plan.
describe("PlanDetail - date-only plan period west of UTC (America/Los_Angeles)", () => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
  });
  afterAll(() => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  });

  it("shows the plan period on its own calendar days", async () => {
    registerPlanHandler();
    const { hook } = memoryLocation({ path: "/plans/p1" });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText(/Jan 1/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Jun 30/).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/Dec 31/)).toHaveLength(0);
  });
});

// H23 (docs/code-review-2026-07-07.md): "Collapse all" set `expanded` to {},
// which is exactly the condition the first-load auto-expand keys on, so a
// tick later everything re-opened.
describe("PlanDetail - Collapse all (H23)", () => {
  it("stays collapsed after the auto-expand tick", async () => {
    registerPlanHandler();
    const { hook } = memoryLocation({ path: "/plans/p1" });
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <Router hook={hook}>
          <PlanDetail />
        </Router>
      </QueryClientProvider>,
    );
    // First load auto-expands: the KR row is visible.
    await waitFor(() => expect(document.querySelector('[data-kr-id="abc123"]')).not.toBeNull());

    fireEvent.click(screen.getByText("Collapse all"));
    await waitFor(() => expect(document.querySelector('[data-kr-id="abc123"]')).toBeNull());

    // Let the setTimeout(0) auto-expand fire, then check it did not re-open.
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[data-kr-id="abc123"]')).toBeNull();
  });
});
