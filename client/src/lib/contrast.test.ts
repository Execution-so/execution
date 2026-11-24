import { describe, expect, it } from "vitest";
import { contrast, relativeLuminance } from "./contrast";

describe("contrast", () => {
  it("black on white is 21:1", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
  });
  it("is symmetric", () => {
    expect(contrast("#1C1A17", "#FBFAF8")).toBeCloseTo(contrast("#FBFAF8", "#1C1A17"), 6);
  });
  it("ink-1 on paper passes AA", () => {
    expect(contrast("#1C1A17", "#FBFAF8")).toBeGreaterThanOrEqual(4.5);
  });
  it("white has luminance 1", () => {
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1, 6);
  });
});
