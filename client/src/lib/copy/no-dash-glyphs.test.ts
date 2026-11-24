import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { walkSources } from "@/test/walk-sources";

// The no-dash rule (CLAUDE.md, Pace voice) covers copy, comments and commits.
// copy.coverage.test.ts guards the copy modules' string leaves; this guard
// covers every other client source file, comments included, since the
// 2026-09-07 sweep took the last 188 files to zero. A new dash anywhere under
// client/src (test folders and *.test files aside) fails here with its line.
const ROOT = join(__dirname, "..", "..");
const ANY_DASH = /[\u2013\u2014]/;

describe("no em or en dash glyphs", () => {
  it("no client source file carries an em or en dash, comments included", () => {
    const hits: string[] = [];
    for (const file of walkSources(ROOT)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((l, i) => {
        if (ANY_DASH.test(l)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
