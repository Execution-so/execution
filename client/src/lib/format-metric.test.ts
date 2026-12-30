import { describe, it, expect } from "vitest";
import { formatKrAmount, formatMetricValue } from "./format-metric";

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

describe("formatKrAmount", () => {
  it("groups digits and keeps a word unit after a space", () => {
    expect(formatKrAmount("12000", "users")).toBe("12,000 users");
  });
  it("puts $ in front for $ and usd", () => {
    expect(formatKrAmount("1000000", "$")).toBe("$1,000,000");
    expect(formatKrAmount(5, "usd")).toBe("$5");
  });
  it("uses singular time units without changing the saved unit", () => {
    expect(formatKrAmount("1.00", "days")).toBe("1 day");
    expect(formatKrAmount(2, "days")).toBe("2 days");
  });
  it("attaches %", () => {
    expect(formatKrAmount("12.5", "%")).toBe("12.5%");
  });
  it("shows a value that is not a number as it is", () => {
    expect(formatKrAmount("n/a", null)).toBe("n/a");
  });
});
