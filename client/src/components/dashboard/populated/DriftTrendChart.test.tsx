import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { tokens } from "@/lib/design-tokens";
import { DriftTrendChart } from "./DriftTrendChart";

describe("DriftTrendChart", () => {
  it("renders without crashing for a typical 7-day series", () => {
    renderWithProviders(<DriftTrendChart data={[40, 45, 50, 55, 48, 52, 60]} />);
    expect(screen.getByTestId("drift-trend-chart")).toBeInTheDocument();
  });

  it("line path starts with M and has (n-1) L commands for n data points", () => {
    renderWithProviders(<DriftTrendChart data={[10, 20, 30, 40, 50]} />);
    const line = screen.getByTestId("drift-trend-chart-line");
    const d = line.getAttribute("d") ?? "";
    expect(d.startsWith("M ")).toBe(true);
    // 5 points → 1 M + 4 L commands
    const lCount = (d.match(/L /g) ?? []).length;
    expect(lCount).toBe(4);
  });

  it("area path appends a Z (closed shape) after the line geometry", () => {
    renderWithProviders(<DriftTrendChart data={[20, 30, 40]} />);
    const area = screen.getByTestId("drift-trend-chart-area");
    const d = area.getAttribute("d") ?? "";
    expect(d.startsWith("M ")).toBe(true);
    expect(d.trim().endsWith("Z")).toBe(true);
  });

  it("uses the violet tonal-fg token for the line stroke", () => {
    renderWithProviders(<DriftTrendChart data={[10, 20, 30]} />);
    const line = screen.getByTestId("drift-trend-chart-line");
    expect(line.getAttribute("stroke")).toBe(tokens.status.tonalFg.violet);
  });

  it("renders the 'Need more history' placeholder when data.length < 2", () => {
    renderWithProviders(<DriftTrendChart data={[42]} />);
    expect(screen.getByTestId("drift-trend-chart-placeholder")).toBeInTheDocument();
    expect(screen.getByText(/Need more history/i)).toBeInTheDocument();
    expect(screen.queryByTestId("drift-trend-chart")).toBeNull();
  });

  it("renders the placeholder for empty data", () => {
    renderWithProviders(<DriftTrendChart data={[]} />);
    expect(screen.getByTestId("drift-trend-chart-placeholder")).toBeInTheDocument();
  });

  it("respects custom width and height", () => {
    renderWithProviders(<DriftTrendChart data={[10, 20]} width={800} height={200} />);
    const svg = screen.getByTestId("drift-trend-chart");
    expect(svg.getAttribute("width")).toBe("800");
    expect(svg.getAttribute("height")).toBe("200");
  });

  it("wears the editorial kit: the svg is a block with no inline style, the placeholder is a kit caption box whose only inline values are its size", () => {
    const { container, unmount } = renderWithProviders(<DriftTrendChart data={[10, 20]} className="w-full" />);
    const svg = screen.getByTestId("drift-trend-chart");
    expect(svg.hasAttribute("style")).toBe(false);
    expect(svg.getAttribute("class")).toContain("block");
    expect(svg.getAttribute("class")).toContain("w-full");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    unmount();
    renderWithProviders(<DriftTrendChart data={[42]} width={200} height={50} />);
    const ph = screen.getByTestId("drift-trend-chart-placeholder");
    expect(ph.classList.contains("caption")).toBe(true);
    expect(ph.getAttribute("style")).toBe("width: 200px; height: 50px;");
  });

  it("clamps out-of-range values without crashing", () => {
    renderWithProviders(<DriftTrendChart data={[-50, 0, 50, 100, 250]} />);
    const line = screen.getByTestId("drift-trend-chart-line");
    expect(line.getAttribute("d")).toBeTruthy();
  });
});
