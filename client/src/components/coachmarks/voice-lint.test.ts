import { describe, expect, it } from "vitest";
import { SURFACE_CONFIGS } from "./coachmark-config";

const BANNED_PHRASES = [
  "let me",
  "i'd be happy to",
  "feel free",
  "dive into",
  "delve",
  "robust",
  "comprehensive",
  "nuanced",
  "tapestry",
  "showcase",
  "might be worth",
  "could potentially",
  "may want to consider",
];

const BANNED_VERB_LEVERAGE = /\bleverage\b\s+(?:to|the|your|our|its|their|these|those|this|that|new|legacy|existing|all|some|any|each)/i;

function check(text: string): string | null {
  const lower = text.toLowerCase();
  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) return `banned phrase: "${phrase}"`;
  }
  if (BANNED_VERB_LEVERAGE.test(text)) return `verb 'leverage'`;
  // No emoji in body or title.
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1F000) return `emoji codepoint U+${cp.toString(16)}`;
  }
  return null;
}

describe("Pace voice contract — surface coachmark copy", () => {
  for (const cfg of SURFACE_CONFIGS) {
    it(`title for "${cfg.slug}" passes lint`, () => {
      expect(check(cfg.title)).toBeNull();
    });
    it(`body for "${cfg.slug}" passes lint`, () => {
      expect(check(cfg.body)).toBeNull();
    });
  }
});
