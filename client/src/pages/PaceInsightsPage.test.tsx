import type { ReactElement, ReactNode } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { PaceInsightsPage } from "./PaceInsightsPage";

const wsId = "ws-test-1";

// AppLayout renders the full chrome (sidebar + topbar) and pulls in workspace
// data we don't need for these tests. Pass children through directly.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// Stub useDensity so we don't need the user-prefs query.
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

// useAuth provides currentWorkspace.id — the only field the page reads.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: wsId } }),
}));

// Sonner toast — used by Load More on error. Mock so tests don't depend on
// the toaster being mounted. `vi.hoisted` keeps the mock factory variable
// reference safe under vi.mock's top-level hoisting.
const { toastErrorMock } = vi.hoisted(() => ({ toastErrorMock: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastErrorMock, success: vi.fn() },
}));

function render(ui: ReactElement) {
  return renderWithProviders(ui, { queryClient: makeTestClient() });
}

const mockInsights = [
  {
    id: "i1",
    insightType: "risk",
    title: "KR is at risk",
    description: "Progress has stalled for 14 days.",
    severity: "high" as const,
    relatedEntityType: "key_result",
    relatedEntityId: "kr1",
    createdAt: new Date().toISOString(),
  },
  {
    id: "i2",
    insightType: "blocker",
    title: "Initiative blocked",
    description: "Owner flagged a hard dependency.",
    severity: "high" as const,
    relatedEntityType: "initiative",
    relatedEntityId: "init1",
    createdAt: new Date().toISOString(),
  },
];

beforeEach(() => {
  toastErrorMock.mockClear();
  server.use(
    http.get(`/api/workspaces/${wsId}/dashboard/pace-insights`, () =>
      HttpResponse.json({
        success: true,
        data: { items: mockInsights, count: 2, hasMore: false },
      }),
    ),
  );
});

afterEach(() => {
  // Nothing to clean — vi.mock factories live for the test file lifetime.
});

describe("PaceInsightsPage", () => {
  it("renders Pace-voiced subtitle + insight rows", async () => {
    render(<PaceInsightsPage />);
    expect(await screen.findByText(/things i'd surface/i)).toBeInTheDocument();
    expect(await screen.findByText(/KR is at risk/i)).toBeInTheDocument();
    expect(await screen.findByText(/initiative blocked/i)).toBeInTheDocument();
  });

  it("shows skeleton on initial load (not Loader2)", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/dashboard/pace-insights`, async () => {
        await new Promise((r) => setTimeout(r, 100));
        return HttpResponse.json({
          success: true,
          data: { items: [], count: 0, hasMore: false },
        });
      }),
    );
    const { container } = render(<PaceInsightsPage />);
    expect(
      container.querySelectorAll('[data-testid="skeleton-card"]').length,
    ).toBeGreaterThan(0);
  });

  it("shows Pace-voiced empty state when 0 insights", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/dashboard/pace-insights`, () =>
        HttpResponse.json({
          success: true,
          data: { items: [], count: 0, hasMore: false },
        }),
      ),
    );
    render(<PaceInsightsPage />);
    expect(await screen.findByText(/no fresh insights/i)).toBeInTheDocument();
  });

  it("clicking Load More appends next page of results", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/dashboard/pace-insights`, ({ request }) => {
        const url = new URL(request.url);
        const offset = parseInt(url.searchParams.get("offset") ?? "0", 10);
        if (offset === 0) {
          return HttpResponse.json({
            success: true,
            data: { items: [mockInsights[0]], count: 1, hasMore: true },
          });
        }
        return HttpResponse.json({
          success: true,
          data: { items: [mockInsights[1]], count: 1, hasMore: false },
        });
      }),
    );
    const user = userEvent.setup();
    render(<PaceInsightsPage />);
    expect(await screen.findByText(/KR is at risk/i)).toBeInTheDocument();
    const loadMore = await screen.findByRole("button", { name: /load more/i });
    await user.click(loadMore);
    expect(await screen.findByText(/initiative blocked/i)).toBeInTheDocument();
    // Boundary marker replaces the button after final page.
    expect(await screen.findByText(/all caught up/i)).toBeInTheDocument();
  });

  it("renders error card with Pace voice + retry button on fetch failure", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/dashboard/pace-insights`, () =>
        HttpResponse.json({ success: false, error: "Server error" }, { status: 500 }),
      ),
    );
    render(<PaceInsightsPage />);
    expect(
      await screen.findByText(/I couldn't load your insights right now/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /retry/i }),
    ).toBeInTheDocument();
  });
});
