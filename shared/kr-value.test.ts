import { describe, it, expect } from "vitest";
import { krValueSchema, KR_VALUE_MAX } from "./kr-value";

describe("krValueSchema", () => {
  it("accepts a revenue KR past the old 99,999,999.99 ceiling", () => {
    expect(krValueSchema.safeParse(250_000_000).success).toBe(true);
    expect(krValueSchema.safeParse(-42.5).success).toBe(true);
    expect(krValueSchema.safeParse(KR_VALUE_MAX).success).toBe(true);
  });

  it("rejects what the numeric(18,2) column or JS integers cannot hold", () => {
    expect(krValueSchema.safeParse(JSON.parse("1e400")).success).toBe(false); // Infinity
    expect(krValueSchema.safeParse(KR_VALUE_MAX + 1).success).toBe(false);
    expect(krValueSchema.safeParse(NaN).success).toBe(false);
  });
});
