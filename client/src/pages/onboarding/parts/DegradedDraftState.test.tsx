import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DegradedDraftState } from "./DegradedDraftState";

describe("DegradedDraftState", () => {
  it("renders the warning chip and headline", () => {
    render(
      <DegradedDraftState
        placeholderObjectiveTitles={["Launch marketing campaign", "Build analytics dashboard"]}
        onTryAgain={vi.fn()}
        onDiscard={vi.fn()}
        onCommit={vi.fn()}
        isCommitting={false}
        isDiscarding={false}
      />,
    );
    expect(screen.getByText(/Couldn't draft strategy/i)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Pace had trouble drafting your strategy/i }),
    ).toBeInTheDocument();
  });

  it("Try Again button fires onTryAgain", () => {
    const onTryAgain = vi.fn();
    render(
      <DegradedDraftState
        placeholderObjectiveTitles={["a"]}
        onTryAgain={onTryAgain}
        onDiscard={vi.fn()}
        onCommit={vi.fn()}
        isCommitting={false}
        isDiscarding={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(onTryAgain).toHaveBeenCalledOnce();
  });

  it("Discard-and-continue fires onDiscard without confirm modal", () => {
    const onDiscard = vi.fn();
    render(
      <DegradedDraftState
        placeholderObjectiveTitles={["a"]}
        onTryAgain={vi.fn()}
        onDiscard={onDiscard}
        onCommit={vi.fn()}
        isCommitting={false}
        isDiscarding={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Discard and continue/i }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  // Measured 2026-09-08 at 393px: both buttons use the default-size `.btn`
  // (no `-sm`/`-lg`), which measures 37px tall, the kit's `pointer: coarse`
  // bump in editorial.css only lifts `.btn-sm` and friends to 44px. These are
  // the only two primary actions on the degraded-draft branch of the success
  // screen, so they need the same touch-target floor.
  it("keeps Try again and Discard-and-continue at 44px touch targets on coarse-pointer devices", () => {
    render(
      <DegradedDraftState
        placeholderObjectiveTitles={["a"]}
        onTryAgain={vi.fn()}
        onDiscard={vi.fn()}
        onCommit={vi.fn()}
        isCommitting={false}
        isDiscarding={false}
      />,
    );
    const tryAgain = screen.getByRole("button", { name: /Try again/i });
    const discard = screen.getByRole("button", { name: /Discard and continue/i });
    expect(tryAgain.className).toContain("[@media(pointer:coarse)]:min-h-11");
    expect(discard.className).toContain("[@media(pointer:coarse)]:min-h-11");
  });
});
