import { describe, it, expect } from "vitest";
import { renderWithProviders } from "@/test/test-utils";
import { PaceOrb } from "./PaceOrb";
import { tokens } from "@/lib/design-tokens";

function toComputedColor(hex: string): string {
  const probe = document.createElement("div");
  probe.style.background = hex;
  return probe.style.background;
}

describe("PaceOrb", () => {
  it("renders a wireframe globe SVG at the requested size", () => {
    const { container } = renderWithProviders(<PaceOrb size={120} state="idle" />);
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute("width")).toBe("120");
    expect(svg?.getAttribute("height")).toBe("120");
  });

  it("uses the violet status color when thinking", () => {
    const { container } = renderWithProviders(<PaceOrb size={80} state="thinking" />);
    const dot = container.querySelector("[data-testid='pace-orb-status']") as HTMLElement;
    expect(dot.style.background).toBe(toComputedColor(tokens.accent.violetLight));
  });

  it("gives each instance a unique gradient id when multiple are mounted", () => {
    const { container } = renderWithProviders(
      <>
        <PaceOrb size={80} state="idle" />
        <PaceOrb size={80} state="thinking" />
      </>,
    );
    const gradients = container.querySelectorAll("radialGradient");
    expect(gradients).toHaveLength(2);
    const id1 = gradients[0].getAttribute("id");
    const id2 = gradients[1].getAttribute("id");
    expect(id1).toBeTruthy();
    expect(id2).toBeTruthy();
    expect(id1).not.toBe(id2);
  });

  it("uses the green status color when idle or success", () => {
    const idle = renderWithProviders(<PaceOrb size={80} state="idle" />);
    const idleDot = idle.container.querySelector("[data-testid='pace-orb-status']") as HTMLElement;
    expect(idleDot.style.background).toBe(toComputedColor(tokens.status.success));
    idle.unmount();

    const success = renderWithProviders(<PaceOrb size={80} state="success" />);
    const successDot = success.container.querySelector("[data-testid='pace-orb-status']") as HTMLElement;
    expect(successDot.style.background).toBe(toComputedColor(tokens.status.success));
    expect(success.container.querySelector("polyline")).toBeTruthy();
  });
});
