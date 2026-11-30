import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { KrDraftRow } from "./KrDraftRow";

const kr = { title: "Weekly active users", target: "93", unit: "users", baseline: null, baselineFrom: null };

describe("KrDraftRow baselines", () => {
  it("shows a read baseline against the target, with the tool it was read from", () => {
    render(<KrDraftRow kr={{ ...kr, baseline: "31", baselineFrom: "posthog" }} />);
    const row = screen.getByTestId("kr-draft-row");
    expect(row).toHaveTextContent("31 → 93 users");
    expect(row).toHaveTextContent("Baseline read from PostHog");
  });

  it("shows a baseline the user stated plainly, with no caption", () => {
    render(<KrDraftRow kr={{ ...kr, baseline: "300" }} />);
    const row = screen.getByTestId("kr-draft-row");
    expect(row).toHaveTextContent("300 → 93 users");
    expect(row).not.toHaveTextContent(/baseline/i);
  });

  it("says there is no baseline yet and keeps Pace's target, never a 0", () => {
    render(<KrDraftRow kr={{ ...kr, target: "900" }} />);
    const row = screen.getByTestId("kr-draft-row");
    expect(row).toHaveTextContent("No baseline yet");
    expect(row).toHaveTextContent("900 users");
    expect(row).not.toHaveTextContent("→");
    expect(row).not.toHaveTextContent(/\b0\b/);
  });

  // The self-host proof showed an ARR target as "1000000 $".
  it("groups digits and puts a currency sign in front", () => {
    render(<KrDraftRow kr={{ ...kr, target: "1000000", unit: "$" }} />);
    expect(screen.getByTestId("kr-draft-row")).toHaveTextContent("$1,000,000");
  });

  it("puts the currency sign on the baseline too", () => {
    render(<KrDraftRow kr={{ ...kr, baseline: "250000", target: "1000000", unit: "USD" }} />);
    expect(screen.getByTestId("kr-draft-row")).toHaveTextContent("$250,000 → $1,000,000");
  });

  it("attaches a percent sign", () => {
    render(<KrDraftRow kr={{ ...kr, baseline: "12", target: "40", unit: "%" }} />);
    expect(screen.getByTestId("kr-draft-row")).toHaveTextContent("12% → 40%");
  });
});
