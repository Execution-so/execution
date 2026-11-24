import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { SignalReadingFlow } from "./SignalReadingFlow";
import type {
  OnboardingReadingPhase,
} from "@/hooks/use-onboarding-reading-controller";
import type { ReadingStatusWire } from "@shared/onboarding-reading";
import type { SignalStatusWire } from "@shared/onboarding-signals";

// Mock the C3 controller so we unit-test the phase → render mapping directly,
// without driving both polls through MSW. The controller is exercised by its own
// test (use-onboarding-reading-controller.test.ts). This isolates the D8 branch.
interface ControllerResult {
  readingStatus: ReadingStatusWire | null;
  signalStatus: SignalStatusWire | null;
  phase: OnboardingReadingPhase;
}
const mockController = vi.fn<() => ControllerResult>();

vi.mock("@/hooks/use-onboarding-reading-controller", () => ({
  useOnboardingReadingController: () => mockController(),
}));

const READING_DONE: ReadingStatusWire = {
  state: "done",
  sources: [
    { source: "linear", displayName: "Linear", countLine: "1,204 issues", status: "done" },
  ],
  totalDataPoints: 1204,
  sourceCount: 1,
};

const SIGNALS: SignalStatusWire = {
  status: "done-with-signals",
  cards: [
    { type: "drift", sourceLabel: "Linear", prose: "23 in-flight issues have no owner" },
  ],
};

beforeEach(() => {
  mockController.mockReset();
});

describe("SignalReadingFlow — D8 phase machine (C5)", () => {
  it("phase 'signals' → renders the two-panel OnboardingReading with the signal card prose", () => {
    mockController.mockReturnValue({
      readingStatus: READING_DONE,
      signalStatus: SIGNALS,
      phase: "signals",
    });
    const onAdvance = vi.fn();
    render(
      <SignalReadingFlow workspaceId="ws-1" conversationId="conv-1" onAdvance={onAdvance} />,
    );
    // The two-panel screen renders the signal card prose…
    expect(screen.getByText("23 in-flight issues have no owner")).toBeInTheDocument();
    // …and its "Draft my strategy" CTA (the deliberate pause beat).
    expect(screen.getByRole("button", { name: /draft my strategy/i })).toBeInTheDocument();
    // The signals phase does NOT auto-advance — the user clicks through.
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("phase 'running' → renders the interstitial and does NOT call onAdvance", () => {
    mockController.mockReturnValue({
      readingStatus: READING_DONE,
      signalStatus: { status: "running", cards: [] },
      phase: "running",
    });
    const onAdvance = vi.fn();
    render(
      <SignalReadingFlow workspaceId="ws-1" conversationId="conv-1" onAdvance={onAdvance} />,
    );
    // Adapted: the headline now carries a nested <em>data</em> accent word (spec 6.1),
    // so getByText's direct-text-node matcher misses it, assert via the heading's
    // full text content instead.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Reading your data…");
    // The interstitial is NOT the two-panel screen — no "Draft" CTA.
    expect(screen.queryByRole("button", { name: /draft my strategy/i })).not.toBeInTheDocument();
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("phase 'advance' → calls onAdvance exactly once (ref-guarded across re-render)", () => {
    mockController.mockReturnValue({
      readingStatus: READING_DONE,
      signalStatus: { status: "done-empty", cards: [] },
      phase: "advance",
    });
    const onAdvance = vi.fn();
    const { rerender } = render(
      <SignalReadingFlow workspaceId="ws-1" conversationId="conv-1" onAdvance={onAdvance} />,
    );
    expect(onAdvance).toHaveBeenCalledTimes(1);
    // Re-render with the SAME advance phase (a fresh onAdvance identity, as the
    // parent passes an inline arrow) must NOT fire again — the ref guard holds.
    rerender(
      <SignalReadingFlow workspaceId="ws-1" conversationId="conv-1" onAdvance={vi.fn()} />,
    );
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("phase 'advance' → renders the interstitial (no two-panel screen) before unmount", () => {
    mockController.mockReturnValue({
      readingStatus: READING_DONE,
      signalStatus: { status: "done-empty", cards: [] },
      phase: "advance",
    });
    render(
      <SignalReadingFlow workspaceId="ws-1" conversationId="conv-1" onAdvance={vi.fn()} />,
    );
    // The brief "advance" frame shows the interstitial, not the signal screen.
    // Adapted: the headline now carries a nested <em>data</em> accent word (spec 6.1),
    // so getByText's direct-text-node matcher misses it, assert via the heading's
    // full text content instead.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Reading your data…");
    expect(screen.queryByRole("button", { name: /draft my strategy/i })).not.toBeInTheDocument();
  });
});
