import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { TrailLine } from "./TrailLine";
import { tokens } from "@/lib/design-tokens";

/** hex "#7F5A12" -> "rgb(127, 90, 18)", matching how jsdom serializes an inline color style back out. */
function hexToRgbString(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgb(${r}, ${g}, ${b})`;
}

describe("TrailLine", () => {
  it("renders text content", () => {
    renderWithProviders(<TrailLine t="Cross-referencing 312 marketplaces" state="done" delay="0s" />);
    expect(screen.getByText(/Cross-referencing 312 marketplaces/)).toBeInTheDocument();
  });

  it("renders a streaming caret when state is streaming", () => {
    const { container } = renderWithProviders(
      <TrailLine t="Looking for the leading indicator…" state="streaming" delay="0s" />,
    );
    const caret = container.querySelector("[data-testid='trail-caret']");
    expect(caret).toBeTruthy();
  });

  it("does not render a caret for done state", () => {
    const { container } = renderWithProviders(
      <TrailLine t="Done line" state="done" delay="0s" />,
    );
    expect(container.querySelector("[data-testid='trail-caret']")).toBeNull();
  });
});

describe("TrailLine — drafting state", () => {
  it("renders drafting state with sparkle icon and no caret", () => {
    renderWithProviders(<TrailLine t="Drafting your strategy…" state="drafting" delay="0s" />);
    expect(screen.getByText("Drafting your strategy…")).toBeInTheDocument();
    expect(screen.queryByTestId("trail-caret")).not.toBeInTheDocument();
    expect(screen.getByTestId("trail-drafting-icon")).toBeInTheDocument();
  });

  it("drafting state uses status.warning amber color, NOT violet (semantic differentiation from streaming)", () => {
    renderWithProviders(<TrailLine t="Drafting your strategy…" state="drafting" delay="0s" />);
    const text = screen.getByText("Drafting your strategy…");
    const style = (text.getAttribute("style") || "").toLowerCase();
    expect(style).toMatch(hexToRgbString(tokens.status.warning).toLowerCase());
    expect(style).not.toContain(hexToRgbString(tokens.accent.violetLight).toLowerCase());
  });
});
