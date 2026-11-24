import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contrast } from "@/lib/contrast";

const css = readFileSync(resolve(__dirname, "editorial.css"), "utf8");
function token(name: string): string {
  const m = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!m) throw new Error(`token ${name} not found in editorial.css`);
  return m[1];
}

describe("editorial.css text contrast (AA, 4.5:1)", () => {
  const surfaces = ["--paper", "--paper-2", "--paper-3", "--surface", "--surface-in", "--hover-paper"];
  const texts = ["--ink-1", "--ink-2", "--ink-3", "--ed-accent", "--drift", "--caution", "--steady"];

  it.each(texts.flatMap((t) => surfaces.map((s) => [t, s])))("%s on %s >= 4.5", (t, s) => {
    expect(contrast(token(t), token(s))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["--steady", "--steady-tint"],
    ["--caution", "--caution-tint"],
    ["--drift", "--drift-tint"],
    ["--ed-accent", "--ed-accent-tint"],
  ])("stamp text %s on %s >= 4.5", (t, s) => {
    expect(contrast(token(t), token(s))).toBeGreaterThanOrEqual(4.5);
  });

  it("--ink-4 is never used as a text colour", () => {
    // Every `color:` declaration that references ink-4 is a bug; ink-4 is for rules and decoration.
    expect(css.match(/color:\s*var\(--ink-4\)/g)).toBeNull();
  });

  it("body is 16px and the kit is layered and scoped", () => {
    expect(css).toMatch(/--step-0:\s*1rem/);
    expect(css).toMatch(/^@layer editorial\s*\{/m);
    expect(css).toMatch(/html\[data-theme="editorial"\]/);
    expect(css).not.toMatch(/@import url\(/);
    expect(css).not.toMatch(/\.(page|marketing|screen|frame|framelabel)\b/);
  });

  it("navlinks never wrap (768px two-word links) and the focus ring is declared once", () => {
    expect(css).toMatch(/\.navlink\{[^}]*white-space:nowrap/);
    expect(css.match(/\*:focus-visible\{/g)).toHaveLength(1);
  });
});
