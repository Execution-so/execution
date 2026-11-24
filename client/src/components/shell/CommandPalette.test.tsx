import { isCloud } from "@/test/test-utils";
/**
 * Tests for the ⌘K CommandPalette.
 *
 * The palette consumes `usePace()` from AppLayout, which throws outside an
 * AppLayout. We mock the AppLayout module to expose a stub usePace that
 * returns a no-op openChat — matches the production contract well enough for
 * render/interaction assertions and avoids spinning up the full app shell.
 */
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

// cmdk reads ResizeObserver internally; jsdom doesn't ship one.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  ResizeObserverStub;

// cmdk also calls scrollIntoView on selected items; jsdom HTMLElement doesn't
// have it. No-op shim is sufficient for assertion-based tests.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function () {};
}

const openChatMock = vi.fn();

vi.mock("@/layouts/AppLayout", () => ({
  usePace: () => ({ openChat: openChatMock }),
}));

import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { CommandPalette } from "./CommandPalette";

const wsId = "ws-1";

function render(ui: ReactElement) {
  return renderWithProviders(ui, {
    withAuth: true,
    queryClient: makeTestClient(),
  });
}

beforeEach(() => {
  openChatMock.mockReset();
  // useSearchIndex calls useAuth(), which requires AuthProvider. Seed a
  // default /api/auth/me handler so the provider populates currentWorkspace.
  // Tests that need a workspace-scoped fetch override this to point at wsId.
  localStorage.setItem("accessToken", "test-token");
  localStorage.setItem("currentWorkspaceId", wsId);
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u-default", email: "default@x.com", fullName: "Default" },
        workspaces: [{ id: wsId, name: "Acme", subscriptionTier: "pro_plus" }],
      } }),
    ),
  );
});

afterEach(() => {
  localStorage.clear();
});

describe("CommandPalette", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <CommandPalette open={false} onOpenChange={() => {}} />,
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("renders Navigation + Pace groups when open", () => {
    const { getByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} />,
    );
    expect(getByText("NAVIGATION")).toBeInTheDocument();
    expect(getByText("PACE")).toBeInTheDocument();
    expect(getByText("Momentum")).toBeInTheDocument();
    expect(getByText("Open Pace chat")).toBeInTheDocument();
  });

  // protects=the palette lists the pages the sidebar does: a paid page the workspace's plan lacks is left out of both;
  // fails_when=the palette still offers a page whose every read the plan is refused, or drops one the plan has.
  it.runIf(isCloud)("leaves out the pages the workspace's plan does not include", () => {
    const { queryByText, getByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} features={{ driftRadarBasic: false, strategyGraph: false }} />,
    );
    expect(queryByText("Drift Radar")).toBeNull();
    expect(queryByText("Strategy Graph")).toBeNull();
    expect(getByText("Strategy Rooms")).toBeInTheDocument();
    expect(getByText("Documents")).toBeInTheDocument();
    expect(getByText("Momentum")).toBeInTheDocument();
  });

  it.runIf(isCloud)("filters nav items by query (cmdk built-in)", async () => {
    const user = userEvent.setup();
    const { getByPlaceholderText, queryByText, getByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} />,
    );
    const input = getByPlaceholderText(/type a command/i);
    await user.type(input, "drift");
    // Drift Radar still visible after filtering.
    expect(getByText("Drift Radar")).toBeInTheDocument();
    // Momentum should be filtered out.
    expect(queryByText("Momentum")).toBeNull();
  });

  it.runIf(isCloud)("clicking a nav action calls onOpenChange(false)", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    const { getByText } = render(
      <CommandPalette open={true} onOpenChange={onOpenChange} />,
    );
    await user.click(getByText("Drift Radar"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows empty state for unmatched query", async () => {
    const user = userEvent.setup();
    const { getByPlaceholderText, findByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} />,
    );
    await user.type(getByPlaceholderText(/type a command/i), "xyzzyz");
    expect(await findByText(/no commands found/i)).toBeInTheDocument();
  });

  // ─── Eng-review T4 — entity sections + truncated row ─────────────────────

  it("renders initiatives + plans + teams sections after search-index loads", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/search-index`, () =>
        HttpResponse.json({
          success: true,
          data: {
            initiatives: [{ id: "i1", title: "Ship beta" }],
            plans: [{ id: "p1", name: "Q2 OKRs" }],
            teams: [{ id: "t1", name: "Engineering", color: "#10b981" }],
            truncated: { initiatives: false, plans: false, teams: false },
          },
        }),
      ),
    );
    const { findByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} />,
    );
    expect(await findByText("Ship beta")).toBeInTheDocument();
    expect(await findByText("Q2 OKRs")).toBeInTheDocument();
    expect(await findByText("Engineering")).toBeInTheDocument();
  });

  it("shows truncated notice when search-index returns truncated: true", async () => {
    server.use(
      http.get(`/api/workspaces/${wsId}/search-index`, () =>
        HttpResponse.json({
          success: true,
          data: {
            initiatives: Array.from({ length: 500 }, (_, i) => ({
              id: `i${i}`,
              title: `Init ${i}`,
            })),
            plans: [],
            teams: [],
            truncated: { initiatives: true, plans: false, teams: false },
          },
        }),
      ),
    );
    const { findByText } = render(
      <CommandPalette open={true} onOpenChange={() => {}} />,
    );
    expect(await findByText(/showing first 500/i)).toBeInTheDocument();
  });
});
