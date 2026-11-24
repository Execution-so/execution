import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OnboardingReading } from "./OnboardingReading";
import type { ReadingStatusWire } from "@shared/onboarding-reading";
import type { SignalStatusWire } from "@shared/onboarding-signals";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const READING_DONE: ReadingStatusWire = {
  state: "done",
  sources: [
    { source: "linear", displayName: "Linear", countLine: "1,204 issues · 28 projects", status: "done" },
    { source: "stripe", displayName: "Stripe", countLine: "Connected", status: "connected" },
  ],
  totalDataPoints: 1232,
  sourceCount: 2,
};

const DONE_WITH_SIGNALS: SignalStatusWire = {
  status: "done-with-signals",
  cards: [
    { type: "drift", sourceLabel: "Linear", prose: "23 in-flight issues have no owner" },
    { type: "head_start", sourceLabel: "Stripe", prose: "MRR is $42,000 — at target" },
  ],
};

const SIGNAL_RUNNING: SignalStatusWire = {
  status: "running",
  cards: [],
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("OnboardingReading — presentation-only (C4)", () => {
  it("renders the signal cards when done-with-signals", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByText("23 in-flight issues have no owner")).toBeInTheDocument();
    expect(screen.getByText("MRR is $42,000 — at target")).toBeInTheDocument();
    // HEAD START label is rendered inside the MonoTag (DRIFT · LINEAR / HEAD START · STRIPE)
    expect(screen.getByText(/HEAD START/i)).toBeInTheDocument();
    expect(screen.getByText(/DRIFT/i)).toBeInTheDocument();
  });

  it("renders skeletons while the signal run is still running", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={SIGNAL_RUNNING}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    // Skeleton testids present
    expect(screen.getAllByTestId("signal-skeleton").length).toBeGreaterThan(0);
    // No real card prose
    expect(screen.queryByText("23 in-flight issues have no owner")).not.toBeInTheDocument();
  });

  it("renders skeletons when signalStatus is null (initial state)", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={null}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getAllByTestId("signal-skeleton").length).toBeGreaterThan(0);
  });

  it("renders NO skeletons and NO cards when signalStatus is done-empty (settled-empty branch)", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={{ status: "done-empty", cards: [] }}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    // settled-empty: PulledNumbers carries the screen (Task 6); skeletons must be absent.
    expect(screen.queryByTestId("signal-skeleton")).not.toBeInTheDocument();
    expect(screen.queryByText("23 in-flight issues have no owner")).not.toBeInTheDocument();
  });

  it("shows 'Pace pulled these numbers from your tools.' headline when done-empty", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={{ status: "done-empty", cards: [] }}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Pace pulled these numbers from your tools.",
    );
  });

  it("both CTAs (Draft / Review later) call onAdvance", async () => {
    const onAdvance = vi.fn();
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={onAdvance}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /draft my strategy/i }));
    await userEvent.click(screen.getByRole("button", { name: /review later/i }));
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it("left panel reflects readingStatus (source rows + READ SO FAR total)", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    // Source display names from READING_DONE
    expect(screen.getByText("Linear")).toBeInTheDocument();
    expect(screen.getByText("Stripe")).toBeInTheDocument();
    // countLine for Linear
    expect(screen.getByText("1,204 issues · 28 projects")).toBeInTheDocument();
    // READ SO FAR total (toLocaleString of 1232)
    expect(screen.getByText("1,232")).toBeInTheDocument();
  });

  it("announces the signal count in an aria-live region", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    const liveRegion = screen.getByRole("region", { name: /signal cards/i });
    expect(liveRegion).toHaveAttribute("aria-live", "polite");
    // The visually-hidden announcement text is inside the live region
    expect(liveRegion.textContent).toMatch(/2 signals/i);
  });

  it("shows 'Pace found signals worth your attention.' headline when done-with-signals", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Pace found signals worth your attention.",
    );
  });

  it("shows 'Pace is reading your data.' headline when signal run is running", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={SIGNAL_RUNNING}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Pace is reading your data.",
    );
  });

  it("shows 'Synced' in left panel when readingStatus.state === 'done'", () => {
    render(
      <OnboardingReading
        readingStatus={READING_DONE}
        signalStatus={DONE_WITH_SIGNALS}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByText(/Synced 2 sources/i)).toBeInTheDocument();
  });

  it("shows 'Syncing' in left panel when readingStatus.state === 'running'", () => {
    const runningStatus: ReadingStatusWire = {
      ...READING_DONE,
      state: "running",
    };
    render(
      <OnboardingReading
        readingStatus={runningStatus}
        signalStatus={SIGNAL_RUNNING}
        onAdvance={() => {}}
        conversationId="c1"
        workspaceId="ws"
      />,
    );
    expect(screen.getByText(/Syncing 2 sources/i)).toBeInTheDocument();
  });
});
