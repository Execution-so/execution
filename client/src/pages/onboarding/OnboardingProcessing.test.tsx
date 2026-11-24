import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { MockEventSource } from "@/test/mock-event-source";
import { OnboardingProcessing } from "./OnboardingProcessing";

function setupTokenHandler() {
  server.use(
    http.post("/api/pulse/generate-okrs/stream/token", () =>
      HttpResponse.json({ success: true, data: { streamToken: "tok", expiresIn: 60 } }),
    ),
  );
}

const baseProps = {
  conversationId: "conv-1",
  workspaceId: "ws-1",
  elapsedSeconds: 5,
  onComplete: vi.fn(),
  onTransportError: vi.fn(),
  onApplicationError: vi.fn(),
};

describe("OnboardingProcessing (Phase 3)", () => {
  it("renders the headline + subtext + Pace orb", () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    // Adapted: the headline now carries a nested <em>strategy</em> accent word
    // (spec 6.1), so getByText's direct-text-node matcher misses it, assert via
    // the heading's full text content instead.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Building your strategy.");
    expect(screen.getByText(/senior chief of staff/i)).toBeInTheDocument();
  });

  it("does not render the 6-phase constellation", () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    expect(screen.queryByText("Reading context")).not.toBeInTheDocument();
    expect(screen.queryByText("Benchmarking peers")).not.toBeInTheDocument();
    expect(screen.queryByText("Mapping initiatives")).not.toBeInTheDocument();
  });

  it("renders thinking lines as they arrive", async () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "Reading the user's stage carefully.\n\n" }));
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "Series-A so GTM is the wedge" }));
    expect(screen.getByText(/Reading the user's stage carefully/)).toBeInTheDocument();
    expect(screen.getByText(/Series-A so GTM is the wedge/)).toBeInTheDocument();
  });

  it("renders 'Drafting your strategy…' line on drafting event", async () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("drafting", {}));
    expect(screen.getByText("Drafting your strategy…")).toBeInTheDocument();
    expect(screen.getByTestId("trail-drafting-icon")).toBeInTheDocument();
  });

  it("calls onComplete on complete event with draft + isFallback", async () => {
    setupTokenHandler();
    const onComplete = vi.fn();
    render(<OnboardingProcessing {...baseProps} onComplete={onComplete} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    const draft = { planId: "p1", planName: "Plan", focusArea: "X", insight: "", objectives: [], initiatives: [], timePeriodStart: "", timePeriodEnd: "", createdAt: "" };
    act(() => MockEventSource.__lastInstance?.__emit("complete", { draft, isFallback: false }));
    expect(onComplete).toHaveBeenCalledWith(draft, false);
  });

  it("calls onTransportError on transport-level EventSource onerror", async () => {
    setupTokenHandler();
    const onTransportError = vi.fn();
    const onApplicationError = vi.fn();
    render(<OnboardingProcessing {...baseProps} onTransportError={onTransportError} onApplicationError={onApplicationError} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => MockEventSource.__lastInstance?.__emitError());
    expect(onTransportError).toHaveBeenCalled();
    expect(onApplicationError).not.toHaveBeenCalled();
  });

  it("calls onApplicationError (NOT onTransportError) on server-emitted error event with code", async () => {
    setupTokenHandler();
    const onTransportError = vi.fn();
    const onApplicationError = vi.fn();
    render(<OnboardingProcessing {...baseProps} onTransportError={onTransportError} onApplicationError={onApplicationError} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    act(() => MockEventSource.__lastInstance?.__emit("error", { code: "persist_failed", message: "DB write threw" }));
    expect(onApplicationError).toHaveBeenCalledWith("persist_failed");
    expect(onTransportError).not.toHaveBeenCalled();
  });

  it("displays elapsed seconds in the header pill", () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} elapsedSeconds={42} />);
    expect(screen.getByText(/Pace is thinking · 42s/)).toBeInTheDocument();
  });

  it("renders 'Pace is reading your context…' fast-gen placeholder after 2s of silent thinking", async () => {
    vi.useFakeTimers();
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    await act(async () => { await Promise.resolve(); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    expect(screen.queryByText("Pace is reading your context…")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2100));
    expect(screen.getByText("Pace is reading your context…")).toBeInTheDocument();
    act(() => MockEventSource.__lastInstance?.__emit("thinking", { delta: "Reading the user's context now." }));
    expect(screen.queryByText("Pace is reading your context…")).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("status indicator shows 'streaming live' (green) during normal flow", async () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    await act(async () => { await Promise.resolve(); });
    act(() => MockEventSource.__lastInstance?.__emit("connected", {}));
    const indicator = screen.getByTestId("trail-status-indicator");
    expect(indicator.textContent).toContain("streaming live");
  });

  it("status indicator switches to 'connection lost' (amber, no animation) on error", async () => {
    setupTokenHandler();
    render(<OnboardingProcessing {...baseProps} />);
    await act(async () => { await Promise.resolve(); });
    act(() => MockEventSource.__lastInstance?.__emitError());
    const indicator = screen.getByTestId("trail-status-indicator");
    expect(indicator.textContent).toContain("connection lost");
    const dot = indicator.querySelector("span");
    const dotStyle = (dot?.getAttribute("style") || "").toLowerCase();
    expect(dotStyle).not.toContain("phasepulse");
  });
});
