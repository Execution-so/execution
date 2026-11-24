/**
 * The plan page's view switch: the list, a read only board of Key Results by
 * status, and one nested table (Objectives, Key Results, linked Initiatives,
 * and on Cloud the Key Results in other plans that roll up to them).
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import { isCloud } from "@/test/test-utils";
import PlanDetail from "./PlanDetail";

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));
vi.mock("@/layouts/pace-context", () => ({ usePace: () => ({ openChat: vi.fn() }) }));
vi.mock("@/components/dashboard/PlanPredictionSummary", () => ({ PlanPredictionSummary: () => null }));
vi.mock("@/components/shell/TopbarSlot", () => ({
  TopbarSlot: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: { id: "ws1", name: "Acme", slug: "acme", plan: "pro_plus", role: "owner" },
    user: { id: "u1", email: "u@example.com", fullName: "Test User" },
  }),
}));
vi.mock("@/hooks/use-assignable-teams", () => ({
  useAssignableTeams: () => ({ teams: [], isAdmin: true }),
}));
// The Key Result sheet stands in as the title and objective it was opened with.
vi.mock("@/components/dashboard/KeyResultDetails", () => ({
  KeyResultDetails: ({ isOpen, keyResult, objectiveTitle }: any) =>
    isOpen ? <div data-testid="kr-details">{`${keyResult.title} in ${objectiveTitle}`}</div> : null,
}));

const kr = (id: string, title: string, status: string, progress: string, ownerName: string | null = null) => ({
  id,
  title,
  status,
  ownerId: `owner-${id}`,
  ownerName,
  currentValue: progress,
  target: "100",
  baseline: "0",
  unit: "%",
  progressPercentage: progress,
});

const planPayload = {
  plan: { id: "p1", name: "Q2 Plan", status: "active", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-06-30", teamId: null },
  objectives: [
    {
      id: "obj1",
      title: "Grow revenue",
      progressPercentage: "40",
      keyResults: [kr("k1", "Increase MRR", "on_track", "40", "Dana Lee"), { ...kr("k2", "Cut churn", "behind", "0"), baseline: null, currentValue: null }],
    },
    { id: "obj2", title: "Ship faster", progressPercentage: "100", keyResults: [kr("k3", "Halve cycle time", "achieved", "100")] },
  ],
};

const hierarchy = {
  companyTeam: { id: "t-co", name: "Company" },
  companyPlans: [{ id: "p1", name: "Q2 Plan", teamId: "t-co", objectives: planPayload.objectives }],
  teamPlans: [
    {
      id: "p2",
      name: "Growth plan",
      teamId: "t-growth",
      objectives: [
        {
          id: "o2",
          title: "Activate trials",
          keyResults: [kr("child1", "Lift trial conversion", "at_risk", "25"), kr("loose", "Unrelated KR", "on_track", "50")],
        },
      ],
    },
  ],
  teams: [
    { id: "t-co", name: "Company" },
    { id: "t-growth", name: "Growth" },
  ],
  krRelationships: [
    { id: "r1", krId: "child1", relatedKrId: "k1", relationshipType: "parent" },
    // Not a parent link, and a child the hierarchy does not hold: neither shows.
    { id: "r2", krId: "loose", relatedKrId: "k1", relationshipType: "dependency" },
    { id: "r3", krId: "ghost", relatedKrId: "k1", relationshipType: "parent" },
    // A child in this same plan already has its own row under its Objective: not again.
    { id: "r4", krId: "k3", relatedKrId: "k1", relationshipType: "parent" },
  ],
};

const initiatives = [
  { id: "i1", title: "Ship onboarding", status: "in_progress", progressPercentage: "30", keyResultIds: ["k1"] },
  { id: "i2", title: "Pricing page", status: "not_started", progressPercentage: "0", keyResultIds: ["child1"] },
  { id: "i3", title: "Somebody else's work", status: "in_progress", progressPercentage: "0", keyResultIds: ["elsewhere"] },
];

function renderPage() {
  server.use(
    http.get("/api/workspaces/:wsId/plans/:planId", () => HttpResponse.json({ success: true, data: planPayload })),
    http.get("/api/workspaces/:wsId/plans", () => HttpResponse.json({ success: true, data: { plans: [] } })),
    http.get("/api/workspaces/:wsId/decisions", () => HttpResponse.json({ decisions: [] })),
    http.get("/api/workspaces/:wsId/initiatives", () => HttpResponse.json({ success: true, data: { initiatives } })),
  );
  // Registered last so it wins over /plans/:planId.
  server.use(
    http.get("/api/workspaces/:wsId/plans/strategy-hierarchy", () => HttpResponse.json({ success: true, data: hierarchy })),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "returnNull" }) } },
  });
  const { hook } = memoryLocation({ path: "/plans/p1" });
  return render(
    <QueryClientProvider client={qc}>
      <Router hook={hook}>
        <PlanDetail />
      </Router>
    </QueryClientProvider>,
  );
}

const viewButton = async (name: string) =>
  within(await screen.findByRole("group", { name: "View" })).getByRole("button", { name });

beforeEach(() => window.localStorage.clear());

describe("PlanDetail - the view switch", () => {
  it("switches from the list to the board and the nested table, and a reload keeps the choice", async () => {
    const first = renderPage();
    expect(await viewButton("List")).toHaveAttribute("aria-pressed", "true");
    expect((await screen.findAllByTestId("plan-detail-kr-row")).length).toBe(3);

    fireEvent.click(await viewButton("Board"));
    expect(await viewButton("Board")).toHaveAttribute("aria-pressed", "true");
    expect(await viewButton("List")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("kr-board-column-on_track")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-detail-kr-row")).toBeNull();

    // A reload: a fresh mount reads the choice back.
    first.unmount();
    renderPage();
    expect(await viewButton("Board")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("kr-board-column-on_track")).toBeInTheDocument();

    fireEvent.click(await viewButton("Nested"));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByTestId("kr-board-column-on_track")).toBeNull();
  });
});

describe("PlanDetail - the board", () => {
  it("puts each Key Result in its status column, in the schema's order, and says so when a column is empty", async () => {
    window.localStorage.setItem("planDetailView", "board");
    renderPage();
    await screen.findByTestId("kr-board-column-on_track");
    const columns = screen.getAllByTestId(/^kr-board-column-/);
    expect(columns.map((c) => within(c).getByRole("heading", { level: 3 }).textContent)).toEqual([
      "Not Started0",
      "On Track1",
      "At Risk0",
      "Behind1",
      "Achieved1",
    ]);
    const [notStarted, onTrack, atRisk, behind, achieved] = columns;
    for (const empty of [notStarted, atRisk]) {
      expect(empty).toHaveTextContent("No Key Results with this status.");
      expect(within(empty).queryByRole("button")).toBeNull();
    }
    const mrr = within(onTrack).getByRole("button");
    for (const text of ["Increase MRR", "Grow revenue", "Dana Lee", "40 / 100 %", "40%"]) expect(mrr).toHaveTextContent(text);
    expect(within(behind).getByRole("button")).toHaveTextContent("Cut churn");
    expect(within(behind).getByRole("button")).toHaveTextContent("No owner");
    // fails_when=a Key Result nobody measured shows as 0 and 0% on its card
    expect(within(behind).getByRole("button")).toHaveTextContent("No baseline yet / 100 %");
    expect(within(behind).getByRole("button")).not.toHaveTextContent("0%");
    expect(within(achieved).getByRole("button")).toHaveTextContent("Halve cycle timeShip faster");
  });

  it("opens a card's Key Result the way the list opens it", async () => {
    window.localStorage.setItem("planDetailView", "board");
    renderPage();
    fireEvent.click(within(await screen.findByTestId("kr-board-column-behind")).getByRole("button"));
    expect(await screen.findByTestId("kr-details")).toHaveTextContent("Cut churn in Grow revenue");
  });
});

describe("PlanDetail - the nested table", () => {
  it("opens with Objectives and their Key Results, then shows linked Initiatives when opened", async () => {
    window.localStorage.setItem("planDetailView", "nested");
    renderPage();
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("button", { name: "Grow revenue" })).toHaveAttribute("aria-expanded", "true");
    const mrr = await within(table).findByRole("button", { name: "Increase MRR" });
    expect(mrr).toHaveAttribute("aria-expanded", "false");
    // Nothing hangs off this one, so it does not expand.
    expect(within(table).getByText("Cut churn")).toBeInTheDocument();
    expect(within(table).queryByRole("button", { name: "Cut churn" })).toBeNull();
    // fails_when=a Key Result nobody measured shows 0% in the table
    expect(within(table).getByText("Cut churn").closest("tr")).toHaveTextContent("No baseline yet");
    expect(within(table).getByText("Cut churn").closest("tr")).not.toHaveTextContent("0%");

    fireEvent.click(mrr);
    expect(mrr).toHaveAttribute("aria-expanded", "true");
    expect(within(table).getByText("Ship onboarding").closest("tr")).toHaveTextContent("Active");

    fireEvent.click(within(table).getByRole("button", { name: "Grow revenue" }));
    expect(within(table).getByRole("button", { name: "Grow revenue" })).toHaveAttribute("aria-expanded", "false");
    for (const gone of ["Increase MRR", "Ship onboarding"]) {
      expect(within(table).queryByText(gone)).toBeNull();
    }
    expect(within(table).getByText("Halve cycle time")).toBeInTheDocument();
  });

  it("leaves out Key Results and Initiatives that do not hang off this plan's Key Results", async () => {
    window.localStorage.setItem("planDetailView", "nested");
    renderPage();
    const table = await screen.findByRole("table");
    fireEvent.click(await within(table).findByRole("button", { name: "Increase MRR" }));
    expect(within(table).getByText("Ship onboarding")).toBeInTheDocument();
    expect(within(table).queryByText("Unrelated KR")).toBeNull();
    expect(within(table).queryByText("Somebody else's work")).toBeNull();
  });

  it.runIf(isCloud)("under a Key Result, shows a child Key Result from another plan, where it lives, and its own Initiatives", async () => {
    window.localStorage.setItem("planDetailView", "nested");
    renderPage();
    const table = await screen.findByRole("table");
    const mrr = await within(table).findByRole("button", { name: "Increase MRR" });
    expect(within(table).queryByText("Lift trial conversion")).toBeNull();
    fireEvent.click(mrr);
    const child = within(table).getByText("Lift trial conversion").closest("tr")!;
    expect(child).toHaveTextContent("Growth · Growth plan");
    expect(child).toHaveTextContent("At Risk");
    // The child's own Initiative waits until the child is opened.
    expect(within(table).queryByText("Pricing page")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Lift trial conversion" }));
    expect(within(table).getByText("Pricing page").closest("tr")).toHaveTextContent("Planned");
    // The header, two Objectives, three Key Results, the child and its Initiative, and MRR's Initiative.
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 2 + 3 + 1 + 1 + 1);
  });
});
