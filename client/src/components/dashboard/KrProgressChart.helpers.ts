/**
 * Pure helpers for the KrProgressChart SVG. Extracted so we can unit-test
 * coordinate math without mounting the component (vitest jsdom + DOM SVG
 * gets fiddly and these are pure functions anyway).
 *
 * The chart uses a fixed 700×320 viewBox per the design spec. X-axis spans
 * x=40..690 (650 units of plot width; 40px left gutter for y-axis labels).
 * Y-axis spans y=290..50 (240 units of plot height; 0% sits at y=290 to
 * leave room for x-axis labels at y=312).
 */

export const CHART_VIEWBOX = { width: 700, height: 320 } as const;

// Plot rectangle inside the SVG.
export const PLOT_BOX = {
  xMin: 40,
  xMax: 690,
  yMin: 50,   // Top - matches "100" tick spacing of 60px (290 - 4*60 = 50)
  yMax: 290,  // Bottom - anchors the area-fill baseline
} as const;

export interface ChartPoint {
  /** Display label for x-axis tick (e.g. "12 Apr"). Empty string = no tick. */
  label: string;
  /** ISO timestamp. Used to order points; not directly mapped to x. */
  date: string;
  /** Raw KR value at this check-in. */
  value: number;
  /** Pre-computed % of the way from baseline to target, clamped 0..100. */
  pct: number;
}

export interface MappedPoint extends ChartPoint {
  x: number;
  y: number;
}

/**
 * Compute progress percent of the way from baseline → target, clamped 0..100.
 * Mirrors `computeProgress()` in KeyResultDetails but exported pure for tests.
 */
export function progressPct(value: number, baseline: number, target: number): number {
  if (target === baseline) return value >= target ? 100 : 0;
  const pct = ((value - baseline) / (target - baseline)) * 100;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

/**
 * Map a plotting percent (0..100) to a y coordinate in the SVG viewBox.
 * 0% → yMax (bottom), 100% → yMin (top).
 */
export function pctToY(pct: number): number {
  const clamped = Math.min(100, Math.max(0, pct));
  return PLOT_BOX.yMax - (clamped / 100) * (PLOT_BOX.yMax - PLOT_BOX.yMin);
}

/**
 * Distribute N points evenly across the plot width.
 * For N === 1 we anchor to xMax (so a single check-in lands at "today").
 * For N >= 2 we space from xMin..xMax inclusive.
 */
export function indexToX(i: number, total: number): number {
  if (total <= 0) return PLOT_BOX.xMin;
  if (total === 1) return PLOT_BOX.xMax;
  const span = PLOT_BOX.xMax - PLOT_BOX.xMin;
  return PLOT_BOX.xMin + (i / (total - 1)) * span;
}

/**
 * Map raw chart points to SVG (x,y) coordinates.
 */
export function mapPointsToCoords(points: ChartPoint[]): MappedPoint[] {
  return points.map((p, i) => ({
    ...p,
    x: indexToX(i, points.length),
    y: pctToY(p.pct),
  }));
}

/**
 * Build the SVG path "d" string for a polyline through mapped points.
 * Empty input returns "" so callers can short-circuit rendering.
 */
export function buildLinePathD(points: MappedPoint[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  const head = `M ${first.x} ${first.y}`;
  const tail = rest.map((p) => `L ${p.x} ${p.y}`).join(" ");
  return tail ? `${head} ${tail}` : head;
}

/**
 * Build the SVG path "d" string for the closed area fill under the line.
 * Empty input returns "".
 */
export function buildAreaPathD(points: MappedPoint[]): string {
  if (points.length === 0) return "";
  const line = buildLinePathD(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${line} L ${last.x} ${PLOT_BOX.yMax} L ${first.x} ${PLOT_BOX.yMax} Z`;
}

/**
 * Build the dashed forecast tail extending from the last actual point
 * upward toward (or past) the target. We extrapolate the last segment's
 * slope a fixed visual fraction of the plot height.
 *
 * If there are fewer than 2 points we cannot extrapolate a slope, so we
 * draw a short flat-ish hint angling toward the top-right corner.
 */
export function buildForecastPathD(points: MappedPoint[]): string {
  if (points.length === 0) return "";
  const last = points[points.length - 1];
  if (points.length < 2) {
    // Hint forecast - angle gently up & right.
    return `M ${last.x} ${last.y} Q ${last.x + 25} ${last.y - 15} ${last.x + 40} ${last.y - 25}`;
  }
  const prev = points[points.length - 2];
  const dx = last.x - prev.x;
  const dy = last.y - prev.y;
  const fwdX = last.x + Math.min(60, Math.max(20, dx));
  const fwdY = Math.max(PLOT_BOX.yMin - 20, last.y + dy);
  const ctrlX = (last.x + fwdX) / 2;
  const ctrlY = (last.y + fwdY) / 2 - 10;
  return `M ${last.x} ${last.y} Q ${ctrlX} ${ctrlY} ${fwdX} ${fwdY}`;
}
