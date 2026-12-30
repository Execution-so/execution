/**
 * M27 (docs/code-review-2026-07-07.md): the Edit KR form only disabled Save
 * on an empty title. A cleared Target (or Baseline) went through
 * `parseFloat("") || 0`, so one accidental clear saved baseline == target == 0
 * and the KR rendered 0% forever behind the divide-by-zero guard.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/msw-server";
import { getQueryFn } from "@/lib/queryClient";
import { KeyResultDetails, parseKrEditValues } from "./KeyResultDetails";
import type { KeyResult } from "@/hooks/use-api";
import { krDetailCopy } from "@/lib/copy/krDetail";

describe("parseKrEditValues", () => {
  it("returns numbers for two valid inputs", () => {
    expect(parseKrEditValues("10", "250")).toEqual({ baseline: 10, target: 250 });
  });

  it("accepts a zero baseline", () => {
    expect(parseKrEditValues("0", "5")).toEqual({ baseline: 0, target: 5 });
  });

  it("rejects a cleared target instead of saving 0", () => {
    expect(parseKrEditValues("10", "")).toBeNull();
  });

  it("rejects a cleared baseline", () => {
    expect(parseKrEditValues("", "250")).toBeNull();
  });

  it("rejects text that is not a number", () => {
    expect(parseKrEditValues("10", "abc")).toBeNull();
  });

  it("keeps an empty baseline as null only for a Key Result nobody has measured", () => {
    expect(parseKrEditValues("", "250", true)).toEqual({ baseline: null, target: 250 });
    expect(parseKrEditValues("", "", true)).toBeNull();
    expect(parseKrEditValues("", "abc", true)).toBeNull();
  });
});

// --- Sheet rendering (spec 6.6, G4/G5/G8) -----------------------------------
//
// KeyResultDetails has no prior render-level test suite (only the pure
// helpers above). These tests build a minimal harness: renderWithProviders'
// default QueryClient has no queryFn (fine for components that pass one
// explicitly), but several hooks here (useKRCheckins, useKrPrediction) rely
// on the app's *default* queryFn, so, matching PlanDetail.test.tsx's own
// pattern, we build our own QueryClient with getQueryFn wired in.

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/layouts/AppLayout", () => ({
  usePace: () => ({ openChat: vi.fn() }),
}));

vi.mock("@/context/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/context/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      currentWorkspace: { id: "ws-kr-sheet", role: "owner" },
      workspaceTeams: [],
      user: undefined,
      refreshUser: vi.fn(),
    }),
  };
});

const WS_ID = "ws-kr-sheet";
const PLAN_ID = "plan-kr-sheet";
const KR_ID = "kr-sheet-1";
const CHECKINS_URL = `/api/workspaces/${WS_ID}/plans/${PLAN_ID}/key-results/${KR_ID}/checkins`;
const LINKED_URL = `/api/workspaces/${WS_ID}/initiatives/key-results/${KR_ID}`;

const baseKr: KeyResult = {
  id: KR_ID,
  objectiveId: "obj-1",
  title: "Annual recurring revenue",
  description: null,
  ownerId: "user-1",
  baseline: "0",
  target: "1000",
  currentValue: "500",
  progressPercentage: "50",
  unit: "count",
  status: "on_track",
  weight: "1",
  measurementFrequency: "monthly",
  orderIndex: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "returnNull" }) },
      mutations: { retry: false },
    },
  });
}

function registerDefaultHandlers(checkins: unknown[] = []) {
  server.use(
    http.get(CHECKINS_URL, () => HttpResponse.json({ success: true, data: { checkins } })),
    http.get(LINKED_URL, () => HttpResponse.json({ success: true, data: { initiatives: [] } })),
    http.get(`/api/workspaces/${WS_ID}/signal-links`, () =>
      HttpResponse.json({ success: true, data: { links: [], suggestions: [], valueFeeds: [] } }),
    ),
    http.get(`/api/workspaces/${WS_ID}/plans/${PLAN_ID}/key-results/${KR_ID}/pace-narrative`, () =>
      HttpResponse.json({ success: true, data: { status: "empty", reason: "no_checkins" } }),
    ),
    http.get(`/api/workspaces/${WS_ID}/predictions/kr/${KR_ID}`, () =>
      HttpResponse.json({ success: true, data: null }),
    ),
  );
}

function renderSheet({ kr }: { kr?: Partial<KeyResult> } = {}) {
  const { hook } = memoryLocation({ path: "/" });
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <Router hook={hook}>
        <KeyResultDetails
          isOpen
          onClose={vi.fn()}
          keyResult={{ ...baseKr, ...kr }}
          onCreateCheckIn={vi.fn()}
          workspaceId={WS_ID}
          planId={PLAN_ID}
          objectiveTitle="Grow revenue"
          planName="Q3 Plan"
          teamId={null}
        />
      </Router>
    </QueryClientProvider>,
  );
}

describe("KeyResultDetails sheet (spec 6.6, G4, G5, G8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerDefaultHandlers([]);
  });

  it("names the sheet with the KR title and shows current -> target on the headline line (G8, G15.7)", async () => {
    renderSheet({ kr: { title: "Annual recurring revenue", currentValue: "941", target: "1000", unit: "K" } });
    const title = await screen.findByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Annual recurring revenue");
    expect(title).toHaveTextContent("941 K → 1,000 K");
    expect(screen.getByRole("dialog")).toHaveAccessibleName(/Annual recurring revenue/);
  });

  // fails_when=the sheet shows the owner id instead of the name the plan read sends
  it("names the owner, never their id", async () => {
    renderSheet({ kr: { ownerName: "Dana Lee" } });
    expect(await screen.findByText(/Owner Dana Lee/)).toBeInTheDocument();
    expect(screen.queryByText(/user-1/)).toBeNull();
  });

  it("baseline-only chart with zero check-ins (G4)", async () => {
    renderSheet({});
    expect(await screen.findByText("No check-ins yet. Log the first one.")).toBeInTheDocument();
    expect(screen.getByTestId("kr-chart-baseline-only")).toBeInTheDocument();
  });

  it("a logged check-in updates inline, no toast (G5)", async () => {
    let checkins: any[] = [];
    server.use(
      http.get(CHECKINS_URL, () => HttpResponse.json({ success: true, data: { checkins } })),
      http.post(CHECKINS_URL, async ({ request }) => {
        const body = (await request.json()) as { newValue: number; status: string };
        checkins = [
          {
            id: "c1",
            keyResultId: KR_ID,
            userId: "user-1",
            userFullName: "Test User",
            previousValue: baseKr.currentValue,
            newValue: String(body.newValue),
            confidence: null,
            status: body.status,
            comment: null,
            isAutomated: false,
            visibility: "team",
            createdAt: new Date().toISOString(),
          },
          ...checkins,
        ];
        return HttpResponse.json({ success: true, data: { checkin: checkins[0], keyResult: baseKr } });
      }),
    );

    renderSheet({});

    const logButtons = await screen.findAllByRole("button", { name: "Log a check-in" });
    fireEvent.click(logButtons[0]);
    fireEvent.change(screen.getByLabelText("New value"), { target: { value: "950" } });
    fireEvent.click(screen.getByRole("button", { name: "Save check-in" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("950"),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows the work progress line under the value progress", async () => {
    renderSheet({ kr: { workProgress: 60 } });
    const line = await screen.findByTestId("kr-work-progress");
    expect(line).toHaveTextContent("Work progress");
    expect(line).toHaveTextContent("60%");
    expect(line).toHaveTextContent("It does not change the Key Result's own progress.");
  });

  it("shows no work progress line, not 0%, when none counts", async () => {
    renderSheet({ kr: { workProgress: null } });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("kr-work-progress")).toBeNull();
    expect(screen.queryByText("Work progress")).toBeNull();
  });
});

describe("KeyResultDetails with no baseline yet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerDefaultHandlers([]);
  });

  it("says no baseline and not measured, never 0 or 0%, and asks for the first check-in", async () => {
    renderSheet({ kr: { baseline: null, currentValue: null, target: "900", unit: "users", progressPercentage: "0" } });
    const title = await screen.findByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Not measured yet → 900 users");
    expect(screen.getByText("No baseline yet")).toBeInTheDocument();
    expect(screen.getAllByText("Not measured yet").length).toBeGreaterThan(0);
    expect(await screen.findByText(krDetailCopy.empty.noBaselineCheckinTitle)).toBeInTheDocument();
    expect(screen.queryByText(krDetailCopy.empty.noCheckins.title)).not.toBeInTheDocument();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/\b0 \//);
  });
});

describe("KeyResultDetails edit form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerDefaultHandlers([]);
  });

  // fails_when=renaming a Key Result nobody has measured saves a baseline of 0 nobody typed
  it("opens with an empty Baseline for a Key Result with none, and a rename leaves it out of the save", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.patch(`/api/workspaces/${WS_ID}/plans/${PLAN_ID}/key-results/${KR_ID}`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: baseKr });
      }),
    );
    renderSheet({ kr: { baseline: null, currentValue: null } });
    fireEvent.click(await screen.findByTestId("kr-detail-edit"));
    const dialog = await screen.findByRole("dialog", { name: "Edit Key Result" });
    const [baselineInput, targetInput] = within(dialog).getAllByRole("spinbutton");
    expect(baselineInput).toHaveValue(null);
    expect(targetInput).toHaveValue(1000);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).not.toHaveProperty("baseline");
    expect(body).toMatchObject({ target: 1000 });
  });
});

describe("KeyResultDetails linked work", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerDefaultHandlers([]);
  });

  it("lists each linked initiative as a link to its page, with the UI status label", async () => {
    const row = (id: string, title: string, status: string) => ({
      id,
      title,
      status,
      startDate: "2026-01-05",
      endDate: "2026-03-20",
    });
    server.use(
      http.get(LINKED_URL, () =>
        HttpResponse.json({
          success: true,
          data: {
            initiatives: [
              row("init-1", "Ship the billing page", "not_started"),
              row("init-2", "Migrate invoices", "in_progress"),
              row("init-3", "Vendor contract", "blocked"),
            ],
          },
        }),
      ),
    );

    renderSheet({});

    const first = await screen.findByRole("link", { name: /Ship the billing page/ });
    expect(first).toHaveAttribute("href", "/initiatives/init-1");
    expect(first).toHaveTextContent("Planned");
    expect(first).toHaveTextContent("5 Jan to 20 Mar 2026");
    expect(screen.getByRole("link", { name: /Migrate invoices/ })).toHaveTextContent("Active");
    expect(screen.getByRole("link", { name: /Vendor contract/ })).toHaveTextContent("Blocked");
    expect(screen.queryByText(krDetailCopy.empty.noLinkedWork)).not.toBeInTheDocument();
  });

  it("says what the list will hold when nothing is linked", async () => {
    renderSheet({});

    expect(await screen.findByText(krDetailCopy.empty.noLinkedWork)).toBeInTheDocument();
    expect(screen.queryByTestId("kr-linked-initiative-row")).not.toBeInTheDocument();
  });
});
