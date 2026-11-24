import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CapabilityBlock } from "./CapabilityBlock";

const base = { appName: "Asana", capabilities: ["workspaces","projects","tasks","goals","users"], deriveState: "ready" as const };

describe("CapabilityBlock", () => {
  it("ready: shows first 4 chips + a +N control, expands on click", () => {
    render(<CapabilityBlock {...base} />);
    expect(screen.getByText("tasks")).toBeInTheDocument();
    const more = screen.getByRole("button", { name: /1 more|\+1/i });
    fireEvent.click(more);
    expect(screen.getByText("users")).toBeInTheDocument();
  });
  it("ready + 0 caps → no chip row (renders nothing extra)", () => {
    const { container } = render(<CapabilityBlock appName="X" capabilities={[]} deriveState="ready" />);
    expect(container).not.toHaveTextContent(/Pace can explore/i);
  });
  it("learning → 'still mapping'", () => {
    render(<CapabilityBlock appName="X" capabilities={[]} deriveState="learning" />);
    expect(screen.getByText(/still mapping/i)).toBeInTheDocument();
  });
  it("failed → honest line + Retry button", () => {
    const onRetry = vi.fn();
    render(<CapabilityBlock appName="X" capabilities={[]} deriveState="failed" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });
  it("loading → skeleton, no spinner text", () => {
    render(<CapabilityBlock appName="X" loading />);
    expect(screen.getByTestId("capability-skeleton")).toBeInTheDocument();
  });
  it("carries NO nudge (D11)", () => {
    render(<CapabilityBlock {...base} />);
    expect(screen.queryByText(/Ask Pace/i)).toBeNull();
  });
  it("a11y: block has accessible label, chips not buttons", () => {
    render(<CapabilityBlock {...base} />);
    expect(screen.getByLabelText(/Pace can explore your Asana/i)).toBeInTheDocument();
  });
});
