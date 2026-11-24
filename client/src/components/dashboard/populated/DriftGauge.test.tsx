import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { DriftGauge, getDriftTone } from "./DriftGauge";

describe("DriftGauge", () => {
  it("renders without crashing for a typical mid-range score", () => {
    renderWithProviders(<DriftGauge score={47} />);
    expect(screen.getByTestId("drift-gauge")).toBeInTheDocument();
    expect(screen.getByText("47")).toBeInTheDocument();
  });

  it("wears the editorial kit: kit strokes on the arcs, a serif display number, a stamp for the tone, the wrapper size is the only inline value", () => {
    const { container } = renderWithProviders(<DriftGauge score={50} size={100} />);
    const root = screen.getByTestId("drift-gauge");
    expect(root.getAttribute("style")).toBe("width: 100px; height: 86px;");
    expect(container.querySelectorAll("[style]")).toHaveLength(1);
    expect(screen.getByTestId("drift-gauge-track").getAttribute("class")).toContain("stroke-(--rule)");
    const fill = screen.getByTestId("drift-gauge-fill");
    expect(fill.hasAttribute("stroke")).toBe(false);
    expect(fill.getAttribute("class")).toContain("stroke-(--caution)");
    expect(screen.getByText("50").classList.contains("display")).toBe(true);
    const tone = screen.getByTestId("drift-gauge-tone-label");
    expect(tone.classList.contains("stamp")).toBe(true);
    expect(tone.classList.contains("stamp-caution")).toBe(true);
    expect(container.innerHTML).not.toMatch(/#[0-9A-Fa-f]{6}/);
  });

  it("low score (10) tones green: steady ink", () => {
    renderWithProviders(<DriftGauge score={10} />);
    expect(screen.getByTestId("drift-gauge").getAttribute("data-tone")).toBe("green");
    expect(screen.getByText("LOW").classList.contains("stamp-steady")).toBe(true);
    expect(screen.getByTestId("drift-gauge-fill").getAttribute("class")).toContain("stroke-(--steady)");
  });

  it("mid score (50) tones amber: caution ink", () => {
    renderWithProviders(<DriftGauge score={50} />);
    expect(screen.getByTestId("drift-gauge").getAttribute("data-tone")).toBe("amber");
    expect(screen.getByText("MEDIUM").classList.contains("stamp-caution")).toBe(true);
    expect(screen.getByTestId("drift-gauge-fill").getAttribute("class")).toContain("stroke-(--caution)");
  });

  it("high score (80) tones red: drift ink", () => {
    renderWithProviders(<DriftGauge score={80} />);
    expect(screen.getByTestId("drift-gauge").getAttribute("data-tone")).toBe("red");
    expect(screen.getByText("HIGH").classList.contains("stamp-drift")).toBe(true);
    expect(screen.getByTestId("drift-gauge-fill").getAttribute("class")).toContain("stroke-(--drift)");
  });

  it("clamps scores below 0 to 0 (green/LOW)", () => {
    renderWithProviders(<DriftGauge score={-25} />);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByTestId("drift-gauge").getAttribute("data-tone")).toBe("green");
  });

  it("clamps scores above 100 to 100 (red/HIGH)", () => {
    renderWithProviders(<DriftGauge score={250} />);
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByTestId("drift-gauge").getAttribute("data-tone")).toBe("red");
  });

  it("renders at custom size with proportional viewBox", () => {
    const { container } = renderWithProviders(<DriftGauge score={47} size={120} />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute("width")).toBe("120");
  });

  it("getDriftTone boundary buckets", () => {
    expect(getDriftTone(0)).toBe("green");
    expect(getDriftTone(39)).toBe("green");
    expect(getDriftTone(40)).toBe("amber");
    expect(getDriftTone(69)).toBe("amber");
    expect(getDriftTone(70)).toBe("red");
    expect(getDriftTone(100)).toBe("red");
  });
});
