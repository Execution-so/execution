/**
 * v2 design tokens - single JS source of truth for the redesigned app pages
 * and the v3 landing primitives that share `<shared/Atoms>`.
 *
 * Why JS, not CSS variables:
 *   The v2 app surfaces use inline styles (style={{}}) to hit pixel-precise
 *   fidelity with the design files. Mixing inline styles with Tailwind class
 *   precedence fights badly, so the convention for v2 surfaces is:
 *
 *     - Layout (flex, grid, spacing, alignment) → Tailwind utilities
 *     - Visual primitives (colors, fonts, gradients, shadows) → inline style
 *       reading from this module via `tokens.bg.canvas` etc.
 *
 *   Tailwind semantic-color extensions for these tokens are intentionally
 *   not wired yet - the existing `--color-v3-*` palette in index.css would
 *   collide. A future PR can add `--color-v2-*` to `@theme inline` if there's
 *   real demand for utility-class access.
 *
 * Source: derived from the actual JSX of the v2 app design package, NOT the
 * accompanying colors_and_type.css (which uses a stale blue scale).
 *
 * Values are the editorial kit's hexes, verbatim, mirrored from
 * client/src/styles/editorial.css; design-tokens.test.ts fails if one
 * drifts. Colour keys stay 6-digit hex because 74 sites append an alpha
 * byte; gradient keys stay image values because two sites use
 * backgroundImage.
 */

export const tokens = {
  bg: {
    canvas: "#FBFAF8",
    surface: "#FFFFFF",
    subtle: "#F5F3EF",
    elevated: "#FFFFFF",
    driftCard: "#FBEFEA",
    paceCard: "#F1ECFC",
    warnCard: "#FAF3E2",
  },
  border: {
    default: "#E7E2DA",
    subtle: "#EFEBE4",
    strong: "#D5CEC3",
  },
  fg: {
    1: "#1C1A17",
    2: "#4A453F",
    3: "#4A453F",
    4: "#6D665F",
    muted: "#6D665F",
  },
  accent: {
    violet: "#5B2AC4",
    violetLight: "#5B2AC4",
    pink: "#5B2AC4",
    cyan: "#5B2AC4",
  },
  status: {
    success: "#2F6B4F",
    successLight: "#2F6B4F",
    warning: "#7F5A12",
    warningLight: "#7F5A12",
    error: "#A93F26",
    errorLight: "#A93F26",
    tonalBg: {
      red: "#FBEFEA",
      amber: "#FAF3E2",
      green: "#EBF4EF",
      violet: "#F1ECFC",
      neutral: "#F5F3EF",
    },
    tonalBorder: {
      red: "#F0DCD3",
      amber: "#EBDCB6",
      green: "#CFE3D8",
      violet: "#DCCFF7",
      neutral: "#E7E2DA",
    },
    tonalFg: {
      red: "#A93F26",
      amber: "#7F5A12",
      green: "#2F6B4F",
      violet: "#5B2AC4",
      neutral: "#4A453F",
    },
  },
  gradient: {
    primary: "linear-gradient(#5B2AC4, #5B2AC4)",
    primaryShadow: "0 8px 28px -12px rgba(28,26,23,.14), 0 2px 6px rgba(28,26,23,.04)",
    paceWelcome: "linear-gradient(#F1ECFC, #F1ECFC)",
    paceFab: "linear-gradient(#1C1A17, #1C1A17)",
    paceCta: "linear-gradient(#5B2AC4, #5B2AC4)",
    bolt: "linear-gradient(#5B2AC4, #5B2AC4)",
    divider: "linear-gradient(90deg, #E7E2DA, #E7E2DA)",
  },
  monoTag: {
    violet: { bg: "#F1ECFC", fg: "#5B2AC4", border: "#DCCFF7" },
    amber: { bg: "#FAF3E2", fg: "#7F5A12", border: "#EBDCB6" },
    red: { bg: "#FBEFEA", fg: "#A93F26", border: "#F0DCD3" },
    green: { bg: "#EBF4EF", fg: "#2F6B4F", border: "#CFE3D8" },
    neutral: { bg: "#F5F3EF", fg: "#6D665F", border: "#E7E2DA" },
  },
  font: {
    sans: "var(--sans)",
    serif: "var(--serif)",
    mono: 'var(--mono)',
  },
} as const;

export type Tokens = typeof tokens;

// The kit's five mono-tag hues, the only colours in the editorial palette
// meant to sit as flat swatches: the team colour picker, and the fallback
// for a team with no colour on the roadmap.
export const TEAM_COLORS: string[] = [
  tokens.monoTag.violet.fg,
  tokens.monoTag.green.fg,
  tokens.monoTag.amber.fg,
  tokens.monoTag.red.fg,
  tokens.monoTag.neutral.fg,
];
