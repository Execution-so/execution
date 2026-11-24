/** Shared scan patterns for the public (phase 2) and app (phase 3) colour guards. Test-only. */
export const PATTERNS = {
  HEX: /#[0-9a-fA-F]{3,8}\b/g,
  DARK_UTILITY:
    /\b(?:bg|text|border|from|to|via|ring|shadow|fill|stroke|outline|decoration|divide|placeholder|caret|accent)-(?:violet|purple|indigo|blue|sky|cyan|teal|emerald|green|lime|amber|yellow|orange|red|rose|pink|fuchsia|zinc|gray|slate|neutral|stone|black|white)(?:-\d{2,3})?(?:\/\d{1,3})?\b/g,
  INK_4: /text-\(--ink-4\)|color:\s*var\(--ink-4\)/g,
  UNHINTED_STEP: /text-\(--step/g,
  BG_HEX: /bg-\[#/g,
  DATASET_THEME: /dataset\.theme|(?<!\[)data-theme=/g, // a CSS [data-theme=...] selector reads, it never writes
  SPAN_ONCLICK: /<(?:span|div)\s[^>]*onClick/g,
  LEFT_BORDER: /border-l-|borderLeft/g,
  RGBA: /rgba\([^)]*\)/g,
};

/** The kit's own translucent devices: ink (--lift-*, .scrim) and paper (.topbar). */
const KIT_RGBA = /^rgba\(\s*(?:28,\s*26,\s*23|251,\s*250,\s*248)\s*,/;

function all(src: string, re: RegExp): string[] {
  return Array.from(src.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g")), (m) => m[0]);
}

export function scanFile(src: string, allow: RegExp[]) {
  return {
    hexes: all(src, PATTERNS.HEX).filter((h) => !allow.some((re) => re.test(h))),
    utilities: all(src, PATTERNS.DARK_UTILITY),
    ink4: all(src, PATTERNS.INK_4),
    unhintedStep: all(src, PATTERNS.UNHINTED_STEP),
    rgba: all(src, PATTERNS.RGBA).filter((c) => !KIT_RGBA.test(c) && !allow.some((re) => re.test(c))),
  };
}
