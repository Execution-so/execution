import { describe, it, expect } from "vitest";
import { extractScalarAtPath, validateContract, type MetricReadContract } from "./metric-guard";

const C: MetricReadContract = { metricKey: "wau", metricPhrase: "WAU", expectedUnit: "count", expectedAggregation: "rolling", expectedWindow: "7d" };

describe("extractScalarAtPath", () => {
  it("extracts a finite scalar at a nested path", () => {
    expect(extractScalarAtPath({ results: [[1240]] }, "results[0][0]")).toBe(1240);
  });
  it("returns null for non-finite / missing / non-number", () => {
    expect(extractScalarAtPath({ results: [] }, "results[0][0]")).toBeNull();
    expect(extractScalarAtPath({ a: "12" }, "a")).toBeNull();
    expect(extractScalarAtPath({ a: [1, 2] }, "a")).toBeNull(); // array, not scalar
  });
});

describe("validateContract", () => {
  const ok = { responsePath: "results[0][0]", measuresMetric: true } as const;
  it("validated when unit+aggregation+window all match", () => {
    expect(validateContract(1240, { ...ok, unit: "count", aggregation: "rolling", window: "7d" }, C)).toBe("validated");
  });
  it("wrong_value when reported unit mismatches", () => {
    expect(validateContract(1240, { ...ok, unit: "usd" }, C)).toEqual({ gap: "wrong_value" });
  });
  it("low_confidence when measuresMetric false", () => {
    expect(validateContract(1240, { responsePath: "x", measuresMetric: false }, C)).toEqual({ gap: "low_confidence" });
  });
  it("provisional when a contract field is unconfirmed", () => {
    expect(validateContract(1240, { ...ok, unit: "count" /* no aggregation/window */ }, C)).toBe("provisional");
  });
});
