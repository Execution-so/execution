import { describe, it, expect } from "vitest";
import { formatMetricValue } from "./format-metric";

describe("formatMetricValue", () => {
  it("formats usd with a $ and no cents", () => {
    expect(formatMetricValue(12400, "usd")).toBe("$12,400");
  });
  it("formats percent with a trailing %", () => {
    expect(formatMetricValue(31, "percent")).toBe("31%");
  });
  it("keeps one fractional digit for non-integer percent", () => {
    expect(formatMetricValue(31.5, "percent")).toBe("31.5%");
  });
  it("formats count with grouping", () => {
    expect(formatMetricValue(8400, "count")).toBe("8,400");
  });
});
