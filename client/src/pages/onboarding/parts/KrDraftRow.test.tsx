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
});
