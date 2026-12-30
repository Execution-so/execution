import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import {
  DriftSignalsExplainer,
  DRIFT_SIGNALS_DEFS,
} from "./DriftSignalsExplainer";

describe("DriftSignalsExplainer", () => {
  it("renders the heading + lead copy", () => {
    renderWithProviders(<DriftSignalsExplainer />);
    expect(screen.getByText(/The 5 drift signals/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Pace blends these into a single Drift Score/i),
    ).toBeInTheDocument();
  });

  it("wears the editorial kit, not inline v2 styles", () => {
    // .card shell, .rulehead header, .dot status dots carrying a kit
    // background utility, no inline style anywhere.
    renderWithProviders(<DriftSignalsExplainer />);
    const root = screen.getByTestId("drift-signals-explainer");
    expect(root).toHaveClass("card");
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 2, name: /The 5 drift signals/i }).parentElement).toHaveClass("rulehead");
    expect(screen.getByTestId("drift-signal-goal-drift").querySelector(".dot")).toHaveClass("bg-(--drift)");
  });

  it("renders all 5 signal rows with names and weights", () => {
    renderWithProviders(<DriftSignalsExplainer />);
    for (const signal of DRIFT_SIGNALS_DEFS) {
      expect(screen.getByText(signal.name)).toBeInTheDocument();
      expect(screen.getByText(`${signal.weight}%`)).toBeInTheDocument();
    }
  });

  it("renders each signal's 'need' label (data source hint)", () => {
    renderWithProviders(<DriftSignalsExplainer />);
    expect(screen.getByText("Activity")).toBeInTheDocument();
    expect(screen.getByText("GitHub + KRs")).toBeInTheDocument();
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("Pace chats")).toBeInTheDocument();
    expect(screen.getByText("Owners")).toBeInTheDocument();
  });

  it("weights sum to 100% (sanity check on the source-of-truth)", () => {
    const total = DRIFT_SIGNALS_DEFS.reduce((sum, s) => sum + s.weight, 0);
    expect(total).toBe(100);
  });

  it("renders the explainer container with the test id", () => {
    renderWithProviders(<DriftSignalsExplainer />);
    expect(screen.getByTestId("drift-signals-explainer")).toBeInTheDocument();
  });
});
