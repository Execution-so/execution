import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { OnboardingConversation } from "./OnboardingConversation";
import type { OnboardingExtractedState } from "@shared/onboarding";

const empty: OnboardingExtractedState = {
  companyDescription: null,
  userRole: null,
  okrScope: null,
  teamName: null,
  headcount: null,
  stage: null,
  annualGoals: null,
  challenges: null,
  teamStructure: null,
  cadence: null,
};

// 3 of 9 fields filled (companyDescription, stage, headcount) -> pct 33%, step 4.
const baseState = {
  companyDescription: "Acme",
  stage: "seed",
  headcount: 12,
  teamStructure: null,
  annualGoals: null,
  challenges: null,
  cadence: null,
} as unknown as OnboardingExtractedState;

function renderConversation(over: Partial<Parameters<typeof OnboardingConversation>[0]> = {}) {
  return renderWithProviders(
    <OnboardingConversation
      messages={[]}
      extractedState={baseState}
      questionNumber={4}
      totalQuestions={9}
      inputValue=""
      onInputChange={vi.fn()}
      onSend={vi.fn()}
      onChipClick={vi.fn()}
      chips={[]}
      isTyping={false}
      {...over}
    />,
  );
}

describe("OnboardingConversation", () => {
  it("renders all nine Strategy Profile labels in order", () => {
    renderConversation({ extractedState: empty, questionNumber: 1 });
    ["Your role", "OKRs for", "Company", "Stage", "Headcount", "Team structure", "Annual goals", "Challenges", "Cadence"]
      .forEach((label) => expect(screen.getByText(label)).toBeInTheDocument());
  });

  it("marks fields as filled when extractedState has values", () => {
    renderConversation({
      extractedState: { ...empty, companyDescription: "Marketplace", headcount: 12 },
      questionNumber: 3,
    });
    expect(screen.getByText("Marketplace")).toBeInTheDocument();
    expect(screen.getByText("12 people")).toBeInTheDocument();
  });

  it("renders quick-reply chips and fires onChipClick when clicked", () => {
    const onChipClick = vi.fn();
    renderConversation({
      messages: [{ id: "m1", role: "assistant", content: "Q1?", timestamp: new Date() }],
      extractedState: empty,
      questionNumber: 1,
      chips: [{ label: "Marketplace" }, { label: "B2B SaaS" }],
      onChipClick,
    });
    fireEvent.click(screen.getByText("Marketplace"));
    expect(onChipClick).toHaveBeenCalledWith("Marketplace");
  });

  it("does NOT render the 'Skip setup' button", () => {
    renderConversation({ extractedState: empty, questionNumber: 1 });
    expect(screen.queryByText(/skip setup/i)).toBeNull();
  });

  it("disables the send button when inputValue is empty", () => {
    renderConversation({ extractedState: empty, questionNumber: 1, inputValue: "" });
    const sendBtn = screen.getByRole("button", { name: /send/i });
    expect(sendBtn).toBeDisabled();
  });

  // Measured 2026-09-08: the default-size `.btn` (no `-sm`/`-lg` modifier) is
  // 37px tall, the kit's `pointer: coarse` bump in editorial.css only lifts
  // `.btn-sm` and friends to 44px, not the bare default size. Send is the
  // primary composer action, so it needs the same touch-target floor.
  it("keeps the send button at a 44px touch target on coarse-pointer devices", () => {
    renderConversation({ extractedState: empty, questionNumber: 1, inputValue: "hi" });
    const sendBtn = screen.getByRole("button", { name: /send/i });
    expect(sendBtn.className).toContain("[@media(pointer:coarse)]:min-h-11");
  });

  it("renders model chips on the latest assistant message", () => {
    // two assistant turns; chips should appear on the second (scope) turn, not the first
    const onChipClick = vi.fn();
    renderConversation({
      messages: [
        { id: "a1", role: "assistant", content: "What does your company do?", timestamp: new Date() },
        { id: "u1", role: "user", content: "B2B SaaS", timestamp: new Date() },
        { id: "a2", role: "assistant", content: "Company or team OKRs?", timestamp: new Date() },
      ],
      chips: [{ label: "Whole company" }, { label: "My team" }],
      onChipClick,
    });
    const chip = screen.getByRole("button", { name: /my team/i });
    const secondBubble = screen.getByText("Company or team OKRs?");
    // Chip must appear AFTER the second assistant bubble in the DOM tree.
    // If chips were attached to the first message instead, the chip would
    // precede the second bubble and this would be 0 (falsy).
    expect(secondBubble.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The chip must also appear after the first bubble (not before the whole conversation).
    const firstBubble = screen.getByText("What does your company do?");
    expect(firstBubble.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("OnboardingConversation — composer", () => {
  // Adapted: the composer now carries a real, visible <label>"Message Pace"</label>
  // (Task 10 brief) instead of an aria-label="Type your answer" — the accessible
  // name changes accordingly.
  it("the answer textarea wraps long tokens instead of overflowing", () => {
    renderConversation();
    const textarea = screen.getByRole("textbox", { name: /message pace/i }) as HTMLTextAreaElement;
    expect(textarea.style.overflowWrap).toBe("anywhere");
    expect(textarea.style.resize).toBe("none");
  });

  it("labels the composer for screen readers", () => {
    renderConversation();
    expect(screen.getByLabelText("Message Pace")).toBeInTheDocument();
  });
});

describe("OnboardingConversation — progress bar", () => {
  it("renders one accessible progress bar reflecting filled/total", () => {
    renderConversation();
    const bars = screen.getAllByRole("progressbar");
    expect(bars).toHaveLength(1); // header bar only — left mini-bar removed
    const bar = bars[0];
    expect(bar).toHaveAttribute("aria-valuenow", "3");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "9");
    expect(bar).toHaveAttribute("aria-valuetext", "3 of 9 captured");
  });

  it("removes the duplicate left-panel gradient bar (only the header bar's 90deg fill remains)", () => {
    const { container } = renderConversation();
    // Both progress fills use linear-gradient(90deg,...). The logo uses 135deg.
    // Before this change there were two 90deg fills; now exactly one (the header bar).
    const gradientFills = container.querySelectorAll('[style*="90deg"]');
    expect(gradientFills).toHaveLength(1);
  });

  it("still shows the left-panel 'Captured' text counter", () => {
    renderConversation();
    expect(screen.getByText("Captured")).toBeInTheDocument();
  });

  it("renders an empty fill at 0% when nothing is captured", () => {
    renderConversation({ extractedState: empty, questionNumber: 1 });
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveAttribute("aria-valuetext", "0 of 9 captured");
  });
});

describe("OnboardingConversation, sample data (self-hosted installs)", () => {
  it("offers no sample data unless the orchestrator passes the action", () => {
    renderConversation();
    expect(screen.queryByRole("button", { name: "Start with sample data" })).not.toBeInTheDocument();
  });

  it("runs the action on click, and locks the button while the data is being created", () => {
    const onUseSampleData = vi.fn();
    const { unmount } = renderConversation({ onUseSampleData });
    fireEvent.click(screen.getByRole("button", { name: "Start with sample data" }));
    expect(onUseSampleData).toHaveBeenCalledTimes(1);
    unmount();

    renderConversation({ onUseSampleData, isCreatingSampleData: true });
    expect(screen.getByRole("button", { name: "Creating sample data" })).toBeDisabled();
  });
});

describe("OnboardingConversation, quick start (every edition)", () => {
  it("offers the way in with no interview, with or without sample data beside it", () => {
    const { unmount } = renderConversation();
    expect(screen.getByRole("link", { name: "Start with three Key Results" })).toHaveAttribute(
      "href",
      "/onboarding/goals",
    );
    unmount();

    renderConversation({ onUseSampleData: vi.fn() });
    expect(screen.getByRole("link", { name: "Start with three Key Results" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start with sample data" })).toBeInTheDocument();
  });
});
