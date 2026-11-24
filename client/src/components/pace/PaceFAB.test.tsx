import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PaceFAB } from "./PaceFAB";

// Mocks shared across tests — adjusted via the controllers below.
const openChatMock = vi.fn();
const insightsRef: { current: { count: number } } = { current: { count: 0 } };
const paceEnabledRef: { current: boolean } = { current: true };

vi.mock("@/layouts/AppLayout", () => ({
  usePace: () => ({ openChat: openChatMock }),
}));

vi.mock("@/hooks/use-pace-insights-feed", () => ({
  usePaceInsightsFeed: () => ({ data: insightsRef.current }),
}));

vi.mock("@/hooks/use-pace-enabled", () => ({
  usePaceEnabled: () => paceEnabledRef.current,
}));

function renderAt(path: string, ui: ReactNode) {
  const { hook } = memoryLocation({ path });
  return render(<Router hook={hook}>{ui}</Router>);
}

describe("PaceFAB", () => {
  beforeEach(() => {
    openChatMock.mockClear();
    insightsRef.current = { count: 0 };
    paceEnabledRef.current = true;
    delete document.body.dataset.overlayOpen;
  });

  it("renders no notification dot when count is 0", () => {
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.getByTestId("pace-fab")).toBeInTheDocument();
    expect(screen.queryByTestId("pace-fab-dot")).toBeNull();
  });

  it("is hidden while document.body.dataset.overlayOpen is \"1\" (mobile drawer or a Sheet is open)", () => {
    document.body.dataset.overlayOpen = "1";
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
  });

  it("reappears once document.body.dataset.overlayOpen flips back to \"0\"", async () => {
    document.body.dataset.overlayOpen = "1";
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
    await act(async () => {
      document.body.dataset.overlayOpen = "0";
      // MutationObserver callbacks run as a microtask.
      await Promise.resolve();
    });
    expect(screen.getByTestId("pace-fab")).toBeInTheDocument();
  });

  it("renders the notification dot when count > 0", () => {
    insightsRef.current = { count: 3 };
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.getByTestId("pace-fab-dot")).toBeInTheDocument();
    expect(screen.getByTestId("pace-fab")).toHaveAttribute(
      "aria-label",
      "Open Pace (3 new insights)",
    );
  });

  it("uses singular aria-label when count === 1", () => {
    insightsRef.current = { count: 1 };
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.getByTestId("pace-fab")).toHaveAttribute(
      "aria-label",
      "Open Pace (1 new insight)",
    );
  });

  it("calls openChat() on click when count = 0", () => {
    renderAt("/dashboard", <PaceFAB />);
    act(() => {
      screen.getByTestId("pace-fab").click();
    });
    expect(openChatMock).toHaveBeenCalledOnce();
    expect(openChatMock).toHaveBeenCalledWith();
  });

  // REGRESSION GUARD (2026-05-13 inverse of the prior /pace/insights deep-
  // link): the FAB is a single predictable affordance - clicking ALWAYS
  // opens the chat, even with unread insights. The notification dot is
  // informational only. (Users expected the FAB to open chat; the deep-
  // link to /pace/insights from PR `cee1ccc` confused them.)
  it("count > 0 still opens the chat panel, does NOT navigate to /pace/insights", () => {
    insightsRef.current = { count: 3 };
    const { hook, history } = memoryLocation({ path: "/dashboard", record: true });
    render(
      <Router hook={hook}>
        <PaceFAB />
      </Router>,
    );
    act(() => {
      screen.getByTestId("pace-fab").click();
    });
    expect(openChatMock).toHaveBeenCalledOnce();
    // History should be unchanged — only the initial /dashboard entry.
    expect(history.filter((h) => h === "/pace/insights")).toHaveLength(0);
  });

  it("is hidden on /pace (full-page chat)", () => {
    renderAt("/pace", <PaceFAB />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
  });

  it("is hidden on /pace/insights (the page count>0 click navigates to)", () => {
    renderAt("/pace/insights", <PaceFAB />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
  });

  it("is hidden when the parent passes hidden=true (KR slide-over case)", () => {
    renderAt("/dashboard", <PaceFAB hidden />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
  });

  it("is hidden when workspace-level Pace toggle is OFF", () => {
    paceEnabledRef.current = false;
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.queryByTestId("pace-fab")).toBeNull();
  });

  it("does NOT pulse on first render even when count > 0 (e.g. page reload)", () => {
    insightsRef.current = { count: 4 };
    renderAt("/dashboard", <PaceFAB />);
    expect(screen.getByTestId("pace-fab")).toHaveAttribute("data-pulsing", "0");
  });

  it("pulses when count INCREASES across renders", async () => {
    insightsRef.current = { count: 2 };
    const { hook } = memoryLocation({ path: "/dashboard" });
    const { rerender } = render(
      <Router hook={hook}>
        <PaceFAB />
      </Router>,
    );
    // Sanity: first render shows the prior count baseline (count=2).
    expect(screen.getByTestId("pace-fab")).toHaveAttribute("data-pulsing", "0");

    // Increment.
    insightsRef.current = { count: 5 };
    await act(async () => {
      rerender(
        <Router hook={hook}>
          <PaceFAB />
        </Router>,
      );
      // Yield so the effect's setState commits before the next assertion.
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(screen.getByTestId("pace-fab")).toHaveAttribute("data-pulsing", "1");
  });

  it("does NOT pulse when count DECREASES (e.g. user resolved an insight)", async () => {
    insightsRef.current = { count: 5 };
    const { rerender } = renderAt("/dashboard", <PaceFAB />);
    insightsRef.current = { count: 2 };
    await act(async () => {
      rerender(<PaceFAB />);
    });
    // Give the effect a microtask to run; if it were going to pulse, it
    // would have set isPulsing by now.
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("pace-fab")).toHaveAttribute("data-pulsing", "0");
  });
});
