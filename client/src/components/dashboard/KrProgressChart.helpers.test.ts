import { describe, it, expect } from "vitest";
import {
  PLOT_BOX,
  progressPct,
  pctToY,
  indexToX,
  mapPointsToCoords,
  buildLinePathD,
  buildAreaPathD,
  buildForecastPathD,
  type ChartPoint,
} from "./KrProgressChart.helpers";

describe("KrProgressChart helpers", () => {
  describe("progressPct", () => {
    it("returns 0 at baseline", () => {
      expect(progressPct(0, 0, 10)).toBe(0);
    });
    it("returns 100 at target", () => {
      expect(progressPct(10, 0, 10)).toBe(100);
    });
    it("returns 50 at midpoint", () => {
      expect(progressPct(5, 0, 10)).toBe(50);
    });
    it("clamps below 0", () => {
      expect(progressPct(-5, 0, 10)).toBe(0);
    });
    it("clamps above 100", () => {
      expect(progressPct(20, 0, 10)).toBe(100);
    });
    it("handles target equal to baseline (achieved)", () => {
      expect(progressPct(5, 5, 5)).toBe(100);
      expect(progressPct(4, 5, 5)).toBe(0);
    });
    it("handles a non-zero baseline", () => {
      expect(progressPct(50, 25, 75)).toBe(50);
    });
  });

  describe("pctToY", () => {
    it("maps 0% to yMax (bottom)", () => {
      expect(pctToY(0)).toBe(PLOT_BOX.yMax);
    });
    it("maps 100% to yMin (top)", () => {
      expect(pctToY(100)).toBe(PLOT_BOX.yMin);
    });
    it("maps 50% to the midpoint", () => {
      const expected = (PLOT_BOX.yMax + PLOT_BOX.yMin) / 2;
      expect(pctToY(50)).toBe(expected);
    });
    it("clamps below 0", () => {
      expect(pctToY(-10)).toBe(PLOT_BOX.yMax);
    });
    it("clamps above 100", () => {
      expect(pctToY(120)).toBe(PLOT_BOX.yMin);
    });
  });

  describe("indexToX", () => {
    it("anchors a single point to xMax", () => {
      expect(indexToX(0, 1)).toBe(PLOT_BOX.xMax);
    });
    it("places first of N at xMin and last at xMax", () => {
      expect(indexToX(0, 5)).toBe(PLOT_BOX.xMin);
      expect(indexToX(4, 5)).toBe(PLOT_BOX.xMax);
    });
    it("evenly distributes intermediate points", () => {
      const span = PLOT_BOX.xMax - PLOT_BOX.xMin;
      expect(indexToX(2, 5)).toBe(PLOT_BOX.xMin + span * 0.5);
    });
  });

  describe("mapPointsToCoords", () => {
    it("returns same length", () => {
      const pts: ChartPoint[] = [
        { date: "2026-01-01", label: "1 Jan", value: 0, pct: 0 },
        { date: "2026-02-01", label: "1 Feb", value: 5, pct: 50 },
        { date: "2026-03-01", label: "1 Mar", value: 10, pct: 100 },
      ];
      const mapped = mapPointsToCoords(pts);
      expect(mapped).toHaveLength(3);
    });
    it("first point lands at xMin/yMax for [0,_,_]", () => {
      const pts: ChartPoint[] = [
        { date: "a", label: "", value: 0, pct: 0 },
        { date: "b", label: "", value: 0, pct: 0 },
      ];
      const mapped = mapPointsToCoords(pts);
      expect(mapped[0].x).toBe(PLOT_BOX.xMin);
      expect(mapped[0].y).toBe(PLOT_BOX.yMax);
    });
  });

  describe("buildLinePathD", () => {
    it("returns empty string for empty points", () => {
      expect(buildLinePathD([])).toBe("");
    });
    it("emits M for one point", () => {
      const pts = mapPointsToCoords([
        { date: "a", label: "", value: 1, pct: 50 },
      ]);
      const d = buildLinePathD(pts);
      expect(d).toMatch(/^M /);
      expect(d).not.toContain("L ");
    });
    it("emits M then L sequence for multiple points", () => {
      const pts = mapPointsToCoords([
        { date: "a", label: "", value: 0, pct: 0 },
        { date: "b", label: "", value: 5, pct: 50 },
        { date: "c", label: "", value: 10, pct: 100 },
      ]);
      const d = buildLinePathD(pts);
      const lCount = (d.match(/L /g) || []).length;
      expect(d.startsWith("M ")).toBe(true);
      expect(lCount).toBe(2);
    });
  });

  describe("buildAreaPathD", () => {
    it("returns empty string for empty points", () => {
      expect(buildAreaPathD([])).toBe("");
    });
    it("closes the path back to baseline (Z)", () => {
      const pts = mapPointsToCoords([
        { date: "a", label: "", value: 0, pct: 0 },
        { date: "b", label: "", value: 5, pct: 50 },
      ]);
      const d = buildAreaPathD(pts);
      expect(d.endsWith("Z")).toBe(true);
      // Should mention yMax (the baseline of the area fill)
      expect(d).toContain(`${PLOT_BOX.yMax}`);
    });
  });

  describe("buildForecastPathD", () => {
    it("returns empty string for empty points", () => {
      expect(buildForecastPathD([])).toBe("");
    });
    it("returns a single-segment hint when only one actual point", () => {
      const pts = mapPointsToCoords([
        { date: "a", label: "", value: 1, pct: 50 },
      ]);
      const d = buildForecastPathD(pts);
      expect(d).toMatch(/^M /);
      expect(d).toContain("Q ");
    });
    it("extrapolates from the last segment for >=2 points", () => {
      const pts = mapPointsToCoords([
        { date: "a", label: "", value: 0, pct: 0 },
        { date: "b", label: "", value: 5, pct: 50 },
      ]);
      const d = buildForecastPathD(pts);
      // Should start at last point and end past it (forecast tail extends).
      expect(d).toMatch(/^M /);
      expect(d).toContain("Q ");
    });
  });
});
