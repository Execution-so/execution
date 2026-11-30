import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { walkSources } from "@/test/walk-sources";
import { tokens } from "@/lib/design-tokens";

const CLIENT = join(__dirname, "..");
const kitCss = readFileSync(join(__dirname, "editorial.css"), "utf8");

/** The first family of --serif, --sans and --mono in the kit, e.g. "Gloock". */
const kitFamilies = ["serif", "sans", "mono"].map((v) => {
  const m = kitCss.match(new RegExp(`--${v}:\\s*'([^']+)'`));
  if (!m) throw new Error(`editorial.css has no quoted first family for --${v}`);
  return m[1];
});
// Families the kit used before; naming them in code is just as stale.
const FAMILIES = [...new Set([...kitFamilies, "Inter", "Instrument Serif", "JetBrains Mono"])];
const pattern = new RegExp(`["'\`\\s,(]?(${FAMILIES.map((f) => f.replace(/ /g, "\\s")).join("|")})["'\`,]`);

describe("fonts come from editorial.css only", () => {
  it("no client source names a font family; it uses var(--serif), var(--sans) or var(--mono)", () => {
    const hits: string[] = [];
    for (const file of walkSources(CLIENT)) {
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (pattern.test(line)) hits.push(`${relative(CLIENT, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("the JS mirror points at the kit's variables", () => {
    expect(tokens.font).toEqual({ serif: "var(--serif)", sans: "var(--sans)", mono: "var(--mono)" });
  });

  it("index.html loads every kit family from Google Fonts", () => {
    const html = readFileSync(join(CLIENT, "..", "index.html"), "utf8");
    for (const f of kitFamilies) expect(html).toContain(`family=${f.replace(/ /g, "+")}`);
  });
});
