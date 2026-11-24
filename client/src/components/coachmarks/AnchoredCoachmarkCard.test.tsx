import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AnchoredCoachmarkCard, computeCardPosition } from "./AnchoredCoachmarkCard";

describe("computeCardPosition", () => {
  const viewport = { width: 1280, height: 800 };
  const cardSize = { width: 320, height: 180 };

  it("places below by default", () => {
    const anchor = { top: 100, left: 200, right: 400, bottom: 140, width: 200, height: 40 } as DOMRect;
    const pos = computeCardPosition(anchor, "below", viewport, cardSize);
    expect(pos.top).toBe(140 + 12);
    expect(pos.left).toBe(200);
  });

  it("clamps to viewport when card would overflow right", () => {
    const anchor = { top: 100, left: 1100, right: 1260, bottom: 140, width: 160, height: 40 } as DOMRect;
    const pos = computeCardPosition(anchor, "below", viewport, cardSize);
    expect(pos.left).toBeLessThanOrEqual(viewport.width - cardSize.width - 16);
  });
});

describe("AnchoredCoachmarkCard", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    const a = document.createElement("div");
    a.setAttribute("data-coachmark-anchor", "test-anchor");
    document.body.appendChild(a);
  });

  it("renders title, body, and primary button", () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="Hello"
        body="World"
        primaryLabel="Got it"
        onPrimary={() => {}}
        testIdPrefix="test"
      />
    );
    expect(screen.getByTestId("test-card")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(screen.getByText("World")).toBeInTheDocument();
    expect(screen.getByTestId("test-primary").textContent).toBe("Got it");
  });

  it("fires onPrimary on primary click and onSecondary on Skip click", () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        secondaryLabel="Skip"
        onPrimary={onPrimary}
        onSecondary={onSecondary}
        testIdPrefix="test"
      />
    );
    fireEvent.click(screen.getByTestId("test-primary"));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("test-secondary"));
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it("renders step counter when step prop is provided", () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Next"
        onPrimary={() => {}}
        step={{ idx: 1, total: 4 }}
        stepCounterPrefix="Pace Tour"
        testIdPrefix="test"
      />
    );
    expect(screen.getByTestId("test-step-counter").textContent).toMatch(/Pace Tour.*2\/4/);
  });

  it("does NOT render step counter when step prop is omitted", () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        onPrimary={() => {}}
        testIdPrefix="test"
      />
    );
    expect(screen.queryByTestId("test-step-counter")).not.toBeInTheDocument();
  });

  it("renders Learn more link when learnMoreHref is provided", () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        onPrimary={() => {}}
        learnMoreHref="/drift-radar/guide"
        testIdPrefix="test"
      />
    );
    const link = screen.getByTestId("test-learn-more") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/drift-radar/guide");
  });

  it("calls onSecondary when ESC is pressed", () => {
    const onSecondary = vi.fn();
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        secondaryLabel="Skip"
        onPrimary={() => {}}
        onSecondary={onSecondary}
        testIdPrefix="test"
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it("calls onSecondary when backdrop is clicked", () => {
    const onSecondary = vi.fn();
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        onPrimary={() => {}}
        onSecondary={onSecondary}
        testIdPrefix="test"
      />
    );
    fireEvent.click(screen.getByTestId("test-backdrop"));
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it("moves focus to the primary button on mount", async () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        onPrimary={() => {}}
        testIdPrefix="test"
      />
    );
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("test-primary"));
    });
  });

  it("traps focus inside the card (Tab cycles within primary/secondary/learn-more)", async () => {
    render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        secondaryLabel="Skip"
        onPrimary={() => {}}
        onSecondary={() => {}}
        testIdPrefix="test"
      />
    );
    const primary = screen.getByTestId("test-primary");
    const secondary = screen.getByTestId("test-secondary");
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => expect(document.activeElement).toBe(primary));
    fireEvent.keyDown(primary, { key: "Tab", shiftKey: true });
    await waitFor(() => expect(document.activeElement).toBe(secondary));
    fireEvent.keyDown(secondary, { key: "Tab" });
    await waitFor(() => expect(document.activeElement).toBe(primary));
  });

  it("restores focus to the prior focused element on dismiss", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Trigger";
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const onSecondary = vi.fn();
    const { rerender } = render(
      <AnchoredCoachmarkCard
        anchor="test-anchor"
        anchorAttr="data-coachmark-anchor"
        placement="below"
        title="t"
        body="b"
        primaryLabel="Got it"
        onPrimary={() => {}}
        onSecondary={onSecondary}
        testIdPrefix="test"
      />
    );
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("test-primary")));
    rerender(<></>);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
