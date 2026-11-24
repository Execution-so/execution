import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { AskPaceButton } from "./AskPaceButton";

const openChatMock = vi.fn();
vi.mock("@/layouts/pace-context", () => ({
  usePace: () => ({ openChat: openChatMock }),
}));

describe("AskPaceButton", () => {
  beforeEach(() => {
    openChatMock.mockClear();
    (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
  });

  it("renders the default 'Ask Pace' label", () => {
    render(<AskPaceButton />);
    expect(screen.getByTestId("ask-pace-button")).toHaveTextContent("Ask Pace");
  });

  it("does not render the ⌘ K shortcut tag (misleading — real ⌘K opens the command palette, not Pace)", () => {
    render(<AskPaceButton />);
    expect(screen.getByTestId("ask-pace-button").textContent).not.toContain("⌘ K");
  });

  it("accepts a custom label", () => {
    render(<AskPaceButton label="Talk to Pace" />);
    expect(screen.getByTestId("ask-pace-button")).toHaveTextContent("Talk to Pace");
  });

  it("calls openChat() with no args by default on click", () => {
    render(<AskPaceButton />);
    screen.getByTestId("ask-pace-button").click();
    expect(openChatMock).toHaveBeenCalledTimes(1);
    expect(openChatMock).toHaveBeenCalledWith(undefined);
  });

  it("forwards initialMessage to openChat() on click", () => {
    render(<AskPaceButton initialMessage="What's blocking my Q2 OKRs?" />);
    screen.getByTestId("ask-pace-button").click();
    expect(openChatMock).toHaveBeenCalledWith("What's blocking my Q2 OKRs?");
  });

  it("exposes an accessible aria-label", () => {
    render(<AskPaceButton />);
    expect(screen.getByTestId("ask-pace-button")).toHaveAttribute(
      "aria-label",
      "Open Pace chat to ask a question",
    );
  });

  it("forwards a custom className", () => {
    render(<AskPaceButton className="custom-cta" />);
    expect(screen.getByTestId("ask-pace-button")).toHaveClass("custom-cta");
  });

  it("emits dashboard_ask_pace_click with surface and workspaceId", () => {
    render(<AskPaceButton surface="team" workspaceId="ws_3" />);
    screen.getByTestId("ask-pace-button").click();
    expect(posthog.capture).toHaveBeenCalledWith("dashboard_ask_pace_click", {
      surface: "team",
      workspaceId: "ws_3",
    });
  });
});
