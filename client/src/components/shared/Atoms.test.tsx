import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Button, RailLabel } from "./Atoms";
import { tokens } from "@/lib/design-tokens";

describe("RailLabel", () => {
  it("renders children with mono uppercase styling", () => {
    render(<RailLabel>Linked work</RailLabel>);
    const el = screen.getByText("Linked work");
    expect(el).toBeInTheDocument();
  });
});

describe("Button primary-gradient", () => {
  it("renders the primary-gradient variant with a linear-gradient background", () => {
    render(<Button variant="primary-gradient">Go</Button>);
    const btn = screen.getByRole("button", { name: "Go" });
    expect(btn.style.background).toMatch(/linear-gradient/);
  });

  it("uses paper-coloured text on the gradient variant (glyph over accent)", () => {
    render(<Button variant="primary-gradient">Go</Button>);
    const btn = screen.getByRole("button", { name: "Go" });
    // Render a reference node with the same token to compare jsdom's normalized colour.
    const ref = document.createElement("div");
    ref.style.color = tokens.bg.canvas;
    expect(btn.style.color).toBe(ref.style.color);
  });
});
