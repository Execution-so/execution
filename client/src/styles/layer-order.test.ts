import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Guard for C1: an UNLAYERED `:root { --background: ... }` in index.css beats every layered
// declaration in the cascade, no matter the specificity, so the editorial layer's shadcn HSL
// override (editorial.css) would silently lose. index.css no longer declares a dark-mode
// default for these tokens at all (T1: editorial.css is the only source now), but if one is
// ever reintroduced it must live inside a @layer block, never a bare :root.
const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");

/** Names of the enclosing blocks (their at-rule/selector text) for every offset in the file. */
function enclosingBlocks(source: string, needle: RegExp): string[][] {
  const stack: string[] = [];
  const found: string[][] = [];
  let headerStart = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "{") {
      stack.push(source.slice(headerStart, i).trim().split("\n").pop()!.trim());
      headerStart = i + 1;
    } else if (c === "}") {
      stack.pop();
      headerStart = i + 1;
    } else if (c === ";") {
      headerStart = i + 1;
    }
    if (needle.test(source.slice(i, i + 40))) found.push([...stack]);
  }
  return found;
}

describe("index.css cascade layers", () => {
  it("declares the layer order on line 1", () => {
    expect(css.split("\n")[0]).toBe("@layer theme, base, editorial, components, utilities;");
  });

  // Every token editorial.css overrides in its shadcn HSL block, not just --background.
  const SHADCN_TOKENS = [
    "background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
    "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground",
    "accent", "accent-foreground", "destructive", "destructive-foreground", "border", "input", "ring",
  ];

  it.each(SHADCN_TOKENS)("never declares --%s outside an @layer block", (name) => {
    const sites = enclosingBlocks(css, new RegExp(`^--${name}:`));
    for (const stack of sites) {
      expect(stack.some((s) => s.startsWith("@layer"))).toBe(true);
    }
  });
});
