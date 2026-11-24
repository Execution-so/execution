import { describe, it, expect } from "vitest";
import { dimensionsHash } from "./dimensions-hash";

describe("dimensionsHash", () => {
  it("is order-independent", () => {
    expect(dimensionsHash({ a: 1, b: 2 })).toBe(dimensionsHash({ b: 2, a: 1 }));
  });
  it("empty / null / undefined all map to the same constant hash", () => {
    const h = dimensionsHash({});
    expect(dimensionsHash(null)).toBe(h);
    expect(dimensionsHash(undefined)).toBe(h);
  });
  it("different dimensions → different hash", () => {
    expect(dimensionsHash({ feature: "x" })).not.toBe(dimensionsHash({ feature: "y" }));
  });
});
