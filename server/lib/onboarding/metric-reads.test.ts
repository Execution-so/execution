import { describe, it, expect } from "vitest";
import { extractMrr, extractWau } from "./metric-reads";

describe("metric extractors", () => {
  it("extractMrr reads Stripe MRR from the reporting payload shape (PROVISIONAL)", () => {
    const payload = { data: [{ mrr: 42000 }] };
    expect(extractMrr(payload)).toEqual({ key: "mrr", value: 42000, unit: "usd" });
  });
  it("extractWau reads PostHog weekly active users from results:[[n]]", () => {
    const payload = { results: [[31]] }; // matches the dogfooded WAU HogQL envelope
    expect(extractWau(payload)).toEqual({ key: "wau", value: 31, unit: "count" });
  });
  it("extractWau THROWS (fail-closed) on a malformed/empty envelope — never fabricates 0", () => {
    expect(() => extractWau({ results: [] })).toThrow();
    expect(() => extractWau({ results: [["not-a-number"]] })).toThrow();
    expect(() => extractWau({})).toThrow();
  });
  it("extractMrr THROWS on a missing field", () => {
    expect(() => extractMrr({ data: [] })).toThrow();
    expect(() => extractMrr({})).toThrow();
  });
});
