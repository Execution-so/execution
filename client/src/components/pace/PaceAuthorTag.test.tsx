import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PaceAuthorTag } from "./PaceAuthorTag";

describe("PaceAuthorTag", () => {
  it("renders the visible 'Pace' label", () => {
    render(<PaceAuthorTag />);
    expect(screen.getByTestId("pace-author-tag")).toHaveTextContent("Pace");
  });

  it("renders the ✦ glyph alongside the label", () => {
    render(<PaceAuthorTag />);
    expect(screen.getByTestId("pace-author-tag").textContent).toContain("✦");
  });

  it("uses an accessible aria-label", () => {
    render(<PaceAuthorTag />);
    expect(screen.getByTestId("pace-author-tag")).toHaveAttribute(
      "aria-label",
      "Authored by Pace",
    );
  });

  it("is a kit accent stamp with no inline style (DESIGN.md 0.5 / 0.6)", () => {
    render(<PaceAuthorTag />);
    const tag = screen.getByTestId("pace-author-tag");
    expect(tag).toHaveClass("stamp", "stamp-accent");
    expect(tag).not.toHaveAttribute("style");
  });

  it("accepts a className override", () => {
    render(<PaceAuthorTag className="extra" />);
    expect(screen.getByTestId("pace-author-tag")).toHaveClass("stamp", "extra");
  });
});
