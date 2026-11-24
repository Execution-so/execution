import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { ActivityHeatmap } from "./ActivityHeatmap";

function makeRows(numRows: number, cellsPerRow: number, fillIntensity = 2) {
  return Array.from({ length: numRows }, (_, r) => ({
    name: `Row ${r}`,
    cells: Array.from({ length: cellsPerRow }, () => fillIntensity),
  }));
}

describe("ActivityHeatmap", () => {
  it("renders without crashing for a typical 4x14 grid", () => {
    renderWithProviders(<ActivityHeatmap rows={makeRows(4, 14)} />);
    expect(screen.getByTestId("activity-heatmap")).toBeInTheDocument();
  });

  it("4 rows x 14 cells produces 56 cells", () => {
    renderWithProviders(<ActivityHeatmap rows={makeRows(4, 14)} />);
    const cells = screen.getAllByTestId("activity-heatmap-cell");
    expect(cells).toHaveLength(56);
  });

  it("renders the correct number of row groups", () => {
    renderWithProviders(<ActivityHeatmap rows={makeRows(5, 7)} />);
    const rowGroups = screen.getAllByTestId("activity-heatmap-row");
    expect(rowGroups).toHaveLength(5);
  });

  it("wears the editorial kit: labels are captions, cells step through the accent scale as kit classes, the column count is the only inline value", () => {
    const { container } = renderWithProviders(
      <ActivityHeatmap rows={[{ name: "Strategy", cells: [0, 1, 2, 3, 4] }]} />,
    );
    const root = screen.getByTestId("activity-heatmap");
    // The cells-per-row count is data (the days window), so it rides on a
    // CSS variable that the grid template reads; nothing else is inline.
    expect(root.style.getPropertyValue("--cols")).toBe("5");
    expect(container.querySelectorAll("[style]")).toHaveLength(1);
    expect(screen.getByText("Strategy").classList.contains("caption")).toBe(true);
    const cells = screen.getAllByTestId("activity-heatmap-cell");
    expect(cells[0].className).toContain("bg-(--paper-2)");
    expect(cells[0].className).toContain("border-(--rule)");
    expect(cells[1].className).toContain("bg-(--ed-accent)/20");
    expect(cells[2].className).toContain("bg-(--ed-accent)/40");
    expect(cells[3].className).toContain("bg-(--ed-accent)/60");
    expect(cells[4].className).toMatch(/bg-\(--ed-accent\)(\s|$)/);
    expect(cells[4].className).toContain("border-(--ed-accent)");
    for (const c of cells) expect(c.className).not.toMatch(/#[0-9A-Fa-f]{6}/);
    // Phone: 14 cells cannot share a 215px strip with a 22px min height and a
    // 1.4 ratio (31px cells overlapped at 393), so the label stacks above
    // the strip below sm and the cells size from the track alone.
    const row = screen.getByTestId("activity-heatmap-row");
    expect(row.className).toContain("grid-cols-1");
    expect(row.className).toContain("sm:grid-cols-[100px_1fr]");
    for (const c of cells) expect(c.className).not.toMatch(/min-h-/);
    expect(root.getAttribute("aria-label")).toBe("Activity heatmap, 1 row, up to 5 cells per row");
  });

  it("renders row labels as text nodes", () => {
    renderWithProviders(
      <ActivityHeatmap
        rows={[
          { name: "Strategy", cells: [1, 2] },
          { name: "OKR check-ins", cells: [3, 4] },
        ]}
      />,
    );
    expect(screen.getByText("Strategy")).toBeInTheDocument();
    expect(screen.getByText("OKR check-ins")).toBeInTheDocument();
  });

  it("clamps out-of-range intensities (7 becomes 4, -2 becomes 0)", () => {
    renderWithProviders(
      <ActivityHeatmap rows={[{ name: "Strategy", cells: [-2, 7] }]} />,
    );
    const cells = screen.getAllByTestId("activity-heatmap-cell");
    expect(cells[0].getAttribute("data-intensity")).toBe("0");
    expect(cells[1].getAttribute("data-intensity")).toBe("4");
    expect(cells[0].className).toContain("bg-(--paper-2)");
    expect(cells[1].className).toMatch(/bg-\(--ed-accent\)(\s|$)/);
  });

  it("handles an empty rows array without crashing", () => {
    renderWithProviders(<ActivityHeatmap rows={[]} />);
    const root = screen.getByTestId("activity-heatmap");
    expect(root.getAttribute("data-rows")).toBe("0");
    expect(screen.queryAllByTestId("activity-heatmap-cell")).toHaveLength(0);
  });

  it("widens to fit the longest row when rows have unequal lengths", () => {
    renderWithProviders(
      <ActivityHeatmap
        rows={[
          { name: "A", cells: [1, 2] },
          { name: "B", cells: [1, 2, 3, 4, 0] },
        ]}
      />,
    );
    const root = screen.getByTestId("activity-heatmap");
    expect(root.getAttribute("data-cells-per-row")).toBe("5");
    expect(root.style.getPropertyValue("--cols")).toBe("5");
  });
});
