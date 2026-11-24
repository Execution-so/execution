import { describe, it, expect } from "vitest";
import { densityTokens, resolveDensity, type Density } from "./density-tokens";

describe("density-tokens", () => {
  it("returns comfortable defaults when null", () => {
    expect(resolveDensity(null)).toEqual(densityTokens.comfortable);
  });

  it("returns the requested density", () => {
    expect(resolveDensity("compact")).toEqual(densityTokens.compact);
    expect(resolveDensity("comfortable")).toEqual(densityTokens.comfortable);
    expect(resolveDensity("spacious")).toEqual(densityTokens.spacious);
  });

  it("falls back to comfortable on unknown values", () => {
    expect(resolveDensity("garbage" as Density)).toEqual(densityTokens.comfortable);
  });

  it("token contract: every density has the same keys", () => {
    const keys = Object.keys(densityTokens.comfortable).sort();
    expect(Object.keys(densityTokens.compact).sort()).toEqual(keys);
    expect(Object.keys(densityTokens.spacious).sort()).toEqual(keys);
  });
});
