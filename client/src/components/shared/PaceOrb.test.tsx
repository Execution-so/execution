import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { PaceOrb } from "./Atoms";

describe("PaceOrb", () => {
  it("renders with default size and idle state", () => {
    const { container } = render(<PaceOrb />);
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(screen.getByTestId("pace-orb-status-dot")).toBeInTheDocument();
  });

  it("shows check icon in success state", () => {
    const { container } = render(<PaceOrb state="success" />);
    // wireframe globe SVG + check icon SVG
    expect(container.querySelectorAll("svg").length).toBe(2);
  });

  it("does not show check icon in idle/thinking", () => {
    const { container, rerender } = render(<PaceOrb state="idle" />);
    expect(container.querySelectorAll("svg").length).toBe(1);
    rerender(<PaceOrb state="thinking" />);
    expect(container.querySelectorAll("svg").length).toBe(1);
  });

  it("renders at custom size", () => {
    const { container } = render(<PaceOrb size={120} />);
    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper.style.width).toBe("120px");
    expect(wrapper.style.height).toBe("120px");
  });

  it("marks the halo with data-pace-orb-thinking only in thinking state", () => {
    const { container, rerender } = render(<PaceOrb state="idle" />);
    expect(container.querySelector("[data-pace-orb-thinking]")).toBeNull();
    rerender(<PaceOrb state="thinking" />);
    expect(container.querySelector("[data-pace-orb-thinking]")).not.toBeNull();
  });
});
