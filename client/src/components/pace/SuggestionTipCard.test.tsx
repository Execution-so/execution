import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { SuggestionTipCard } from "./SuggestionTipCard";

const openChatMock = vi.fn();
vi.mock("@/layouts/pace-context", () => ({
  usePace: () => ({ openChat: openChatMock }),
}));

describe("SuggestionTipCard", () => {
  beforeEach(() => {
    openChatMock.mockClear();
    (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
  });

  it("renders the prompt text inside the card", () => {
    render(<SuggestionTipCard prompt="Which KRs are at risk this week?" />);
    expect(screen.getByTestId("suggestion-tip-card")).toHaveTextContent(
      "Which KRs are at risk this week?",
    );
  });

  it("calls openChat(prompt) when clicked", () => {
    render(<SuggestionTipCard prompt="Summarize Q2 progress" />);
    screen.getByTestId("suggestion-tip-card").click();
    expect(openChatMock).toHaveBeenCalledTimes(1);
    expect(openChatMock).toHaveBeenCalledWith("Summarize Q2 progress");
  });

  it("exposes an accessible aria-label that mentions the prompt", () => {
    render(<SuggestionTipCard prompt="What changed in Sales last week?" />);
    expect(screen.getByTestId("suggestion-tip-card")).toHaveAttribute(
      "aria-label",
      "Suggested prompt for Pace: What changed in Sales last week?",
    );
  });

  it("renders as a <button type='button'>", () => {
    render(<SuggestionTipCard prompt="x" />);
    const el = screen.getByTestId("suggestion-tip-card");
    expect(el.tagName).toBe("BUTTON");
    expect(el).toHaveAttribute("type", "button");
  });

  it("forwards a custom className", () => {
    render(<SuggestionTipCard prompt="x" className="my-tip" />);
    expect(screen.getByTestId("suggestion-tip-card")).toHaveClass("my-tip");
  });

  it("merges custom style without losing the dashed border base", () => {
    render(<SuggestionTipCard prompt="x" style={{ marginTop: 12 }} />);
    const el = screen.getByTestId("suggestion-tip-card");
    expect(el.style.marginTop).toBe("12px");
    expect(el.style.border).toContain("dashed");
  });

  it("emits dashboard_suggestion_tip_click with prompt/surface/workspaceId on click", () => {
    render(
      <SuggestionTipCard
        prompt="Why is Q2 drifting?"
        surface="momentum"
        workspaceId="ws_1"
      />,
    );
    screen.getByTestId("suggestion-tip-card").click();
    expect(posthog.capture).toHaveBeenCalledWith(
      "dashboard_suggestion_tip_click",
      {
        prompt: "Why is Q2 drifting?",
        surface: "momentum",
        workspaceId: "ws_1",
      },
    );
  });
});
