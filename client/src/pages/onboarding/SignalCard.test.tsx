import { it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SignalCard } from "./SignalCard";

it("renders the prose body and the source label", () => {
  render(
    <SignalCard
      card={{ type: "drift", sourceLabel: "Linear", prose: "23 in-flight issues have no owner" }}
    />
  );
  expect(screen.getByText("23 in-flight issues have no owner")).toBeInTheDocument();
  // label always renders the (uppercased) source name alongside the type
  expect(screen.getByText(/LINEAR/i)).toBeInTheDocument();
});

it("omits the separator when sourceLabel is empty", () => {
  render(<SignalCard card={{ type: "drift", sourceLabel: "", prose: "x" }} />);
  // no dangling "DRIFT · " — just the type
  expect(screen.getByText("DRIFT")).toBeInTheDocument();
});

it("degrades gracefully on an unknown type (no crash, falls back to a neutral stamp, type still spelled)", () => {
  // Server may ship a new SignalCardType before the client redeploys.
  const card = { type: "anomaly", sourceLabel: "Jira", prose: "z" } as unknown as Parameters<
    typeof SignalCard
  >[0]["card"];
  render(<SignalCard card={card} />);
  // falls back to the neutral quiet stamp rather than rendering no tone at all
  expect(screen.getByTestId("signal-card-type").className).toContain("stamp-quiet");
  // raw type is still spelled in the label (a11y: never color-only)
  expect(screen.getByText(/ANOMALY/i)).toBeInTheDocument();
});

it("spells the type in the label (a11y: type is not color-only)", () => {
  render(
    <SignalCard
      card={{ type: "head_start", sourceLabel: "Stripe", prose: "MRR at target" }}
    />
  );
  // the label text contains the human type + the source
  expect(screen.getByText(/HEAD START/i)).toBeInTheDocument();
  expect(screen.getByText(/STRIPE/i)).toBeInTheDocument();
});

it("encodes the type as a stamp tone (drift=caution, signal=accent, head_start=steady) with no left rule", () => {
  const { container, rerender } = render(
    <SignalCard card={{ type: "drift", sourceLabel: "Linear", prose: "x" }} />
  );
  const cardEl = container.querySelector('[data-testid="signal-card"]') as HTMLElement;

  // Only .pacecard may carry a left border (colour guard rule); this card must not.
  expect(cardEl.getAttribute("style") || "").not.toMatch(/border-left/i);
  expect(cardEl.className).not.toContain("pacecard");

  expect(screen.getByTestId("signal-card-type").className).toContain("stamp-caution");

  rerender(<SignalCard card={{ type: "signal", sourceLabel: "PostHog", prose: "y" }} />);
  expect(screen.getByTestId("signal-card-type").className).toContain("stamp-accent");

  rerender(<SignalCard card={{ type: "head_start", sourceLabel: "Stripe", prose: "z" }} />);
  expect(screen.getByTestId("signal-card-type").className).toContain("stamp-steady");
});
