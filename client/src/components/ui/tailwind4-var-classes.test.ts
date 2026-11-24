import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { walkSources as walk } from "@/test/walk-sources";

// Tailwind 3 wrote a CSS variable as `max-h-[--x]`; Tailwind 4 emits
// `max-height: --x` for that (no `var()`), which browsers drop, so the class is
// silently dead. The v4 form is `max-h-(--x)`. The calendar's 19px cells (#285)
// and seven shadcn menus with no viewport cap came from this.
const DEAD = /\b[a-z-]+-\[--[a-z0-9-]+\]/g;
const ROOT = join(__dirname, "..", "..");

describe("Tailwind 4 CSS variable utilities", () => {
  it("no client file carries the dead Tailwind 3 `x-[--var]` form", () => {
    const hits: string[] = [];
    for (const file of walk(ROOT)) {
      const source = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
      for (const m of source.match(DEAD) ?? []) hits.push(`${relative(ROOT, file)}: ${m}`);
    }
    expect(hits).toEqual([]);
  });
});
