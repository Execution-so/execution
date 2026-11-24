import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { tokens } from "./design-tokens";
import { contrast } from "./contrast";

const HEX6 = /^#[0-9A-F]{6}$/;
const kitCss = readFileSync(resolve(__dirname, "../styles/editorial.css"), "utf8");
const KIT_HEXES = new Set(Array.from(kitCss.matchAll(/#[0-9A-Fa-f]{6}\b/g), (m) => m[0].toUpperCase()));

function colourKeys(obj: Record<string, unknown>, path = ""): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = path ? `${path}.${k}` : k;
    if (typeof v === "string") {
      if (p.startsWith("gradient.") || p.startsWith("font.")) continue;
      out.push([p, v]);
    } else if (v && typeof v === "object") {
      out.push(...colourKeys(v as Record<string, unknown>, p));
    }
  }
  return out;
}

describe("design-tokens: the JS mirror of the editorial kit (E1, T3)", () => {
  const surfaces = [tokens.bg.canvas, tokens.bg.surface, tokens.bg.subtle, tokens.bg.elevated];
  const texts = [tokens.fg[1], tokens.fg[2], tokens.fg[3], tokens.fg[4], tokens.fg.muted, tokens.accent.violet,
    tokens.status.success, tokens.status.warning, tokens.status.error];

  it.each(texts.flatMap((t) => surfaces.map((s) => [t, s])))("%s on %s is AA", (t, s) => {
    expect(contrast(t, s)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["red", "amber", "green", "violet", "neutral"] as const)("tonal %s text on its tint is AA", (k) => {
    expect(contrast(tokens.status.tonalFg[k], tokens.status.tonalBg[k])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokens.monoTag[k].fg, tokens.monoTag[k].bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("every colour key is a 6-digit uppercase hex (74 sites append an alpha byte)", () => {
    for (const [path, value] of colourKeys(tokens as unknown as Record<string, unknown>)) {
      expect(value, path).toMatch(HEX6);
    }
  });

  it("every gradient key except primaryShadow is an image value (two sites use backgroundImage)", () => {
    for (const [k, v] of Object.entries(tokens.gradient)) {
      if (k === "primaryShadow") continue;
      expect(v, `gradient.${k}`).toMatch(/^linear-gradient\(/);
    }
  });

  it("no gradient carries the old violet-pink wash", () => {
    for (const v of Object.values(tokens.gradient)) {
      expect(v).not.toMatch(/rgba\(139|#EC4899|#A78BFA|#8B5CF6/i);
    }
  });

  it("every hex in the module is one of the kit's hexes", () => {
    for (const [path, value] of colourKeys(tokens as unknown as Record<string, unknown>)) {
      expect(KIT_HEXES.has(value.toUpperCase()), `${path} ${value} is not in editorial.css`).toBe(true);
    }
  });

  it("exposes the serif family", () => {
    expect(tokens.font.serif).toContain("Instrument Serif");
  });
});
