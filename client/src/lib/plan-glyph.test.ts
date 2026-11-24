import { describe, expect, it } from "vitest";
import { planGlyph } from "./plan-glyph";

describe("planGlyph (G15.9)", () => {
  it.each([
    ["Q3 2026 company plan", "Q3"],
    ["H1 2026", "H1"],
    ["Enterprise readiness", "ER"],
    ["Growth bets", "GB"],
    ["Platform", "PL"],
    ["", "··"],
  ])("%s -> %s", (name, glyph) => {
    expect(planGlyph(name)).toBe(glyph);
  });
});
