import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "@/test/test-utils";
import { DraftStrategyCard } from "./DraftStrategyCard";

const samplePlans = [
  { id: "p1", type: "Plan" as const, title: "Reach $5M ARR by EOY", meta: "3 KRs · 5 initiatives" },
  { id: "p2", type: "Plan" as const, title: "Ship AI beta", meta: "4 KRs · 7 initiatives" },
  { id: "p3", type: "Plan" as const, title: "Hire 6 engineers", meta: "2 KRs · 2 initiatives" },
];

describe("DraftStrategyCard", () => {
  it("renders all drafted plans with DRAFT pills", () => {
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    expect(screen.getByText("Reach $5M ARR by EOY")).toBeInTheDocument();
    expect(screen.getByText("Ship AI beta")).toBeInTheDocument();
    expect(screen.getByText("Hire 6 engineers")).toBeInTheDocument();
    // Three DRAFT pills
    const drafts = screen.getAllByText("DRAFT");
    expect(drafts).toHaveLength(3);
  });

  it("renders the header label and NEEDS REVIEW tag", () => {
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    expect(screen.getByText(/Pace's draft strategy/i)).toBeInTheDocument();
    expect(screen.getByText("NEEDS REVIEW")).toBeInTheDocument();
  });

  it("fires onReviewAndApprove when primary CTA is clicked", () => {
    const onReviewAndApprove = vi.fn();
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={onReviewAndApprove}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("draft-strategy-review-approve"));
    expect(onReviewAndApprove).toHaveBeenCalledTimes(1);
  });

  it("fires onStartOver when secondary CTA is clicked", () => {
    const onStartOver = vi.fn();
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={onStartOver}
        onOpenPlans={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("draft-strategy-start-over"));
    expect(onStartOver).toHaveBeenCalledTimes(1);
  });

  it("fires onOpenPlans when the Open Plans link is clicked", () => {
    const onOpenPlans = vi.fn();
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={onOpenPlans}
      />,
    );
    fireEvent.click(screen.getByTestId("draft-strategy-open-plans"));
    expect(onOpenPlans).toHaveBeenCalledTimes(1);
  });

  it("renders meta text for each plan", () => {
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    expect(screen.getByText("3 KRs · 5 initiatives")).toBeInTheDocument();
    expect(screen.getByText("4 KRs · 7 initiatives")).toBeInTheDocument();
    expect(screen.getByText("2 KRs · 2 initiatives")).toBeInTheDocument();
  });

  it("wears the editorial kit, not the v2 violet card", () => {
    // Rebrand phase 3 left this card on inline v2 styles. The kit (0.5)
    // covers every piece: .rulehead header (wraps its actions at 393, so
    // the NEEDS REVIEW stamp and Open Plans never break mid-word),
    // .stamp-* tags, .row list, .btn CTAs; no inline style anywhere.
    renderWithProviders(
      <DraftStrategyCard
        plans={samplePlans}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    const root = screen.getByTestId("draft-strategy-card");
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 2, name: /Pace's draft strategy/i }).parentElement).toHaveClass("rulehead");
    expect(screen.getByText("NEEDS REVIEW")).toHaveClass("stamp", "stamp-accent");
    expect(screen.getByTestId("draft-strategy-open-plans")).toHaveClass("btn", "btn-line", "btn-sm");
    expect(screen.getByTestId("draft-strategy-plan-p1")).toHaveClass("row");
    expect(screen.getByTestId("draft-strategy-plan-p1-draft-pill")).toHaveClass("stamp", "stamp-caution");
    expect(screen.getByTestId("draft-strategy-review-approve")).toHaveClass("btn", "btn-ink");
    expect(screen.getByTestId("draft-strategy-start-over")).toHaveClass("btn", "btn-line");
  });

  it("empty branch CTA is a kit button", () => {
    renderWithProviders(
      <DraftStrategyCard
        plans={[]}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
        onDraftWithPace={() => {}}
      />,
    );
    expect(screen.getByTestId("draft-strategy-draft-with-pace")).toHaveClass("btn", "btn-ink");
    expect(screen.getByTestId("draft-strategy-card").querySelectorAll("[style]")).toHaveLength(0);
  });

  it("handles empty plans array without crashing", () => {
    renderWithProviders(
      <DraftStrategyCard
        plans={[]}
        onReviewAndApprove={() => {}}
        onStartOver={() => {}}
        onOpenPlans={() => {}}
      />,
    );
    expect(screen.getByText(/Pace's draft strategy/i)).toBeInTheDocument();
    expect(screen.queryByText("DRAFT")).toBeNull();
  });
});
