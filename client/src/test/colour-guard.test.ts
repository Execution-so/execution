import { describe, expect, it } from "vitest";
import { PATTERNS, scanFile } from "./colour-guard";

describe("colour-guard patterns (E7, E10)", () => {
  it("catches every Tailwind palette family, with shade and opacity", () => {
    const src = 'className="bg-violet-500 text-emerald-400 border-white/10 ring-zinc-800 text-white bg-black/60 fill-red-400"';
    expect(scanFile(src, []).utilities).toEqual([
      "bg-violet-500", "text-emerald-400", "border-white/10", "ring-zinc-800", "text-white", "bg-black/60", "fill-red-400",
    ]);
  });
  it("ignores semantic classes and kit variables", () => {
    const src = 'className="bg-background text-muted-foreground border-(--rule) text-(--drift)"';
    expect(scanFile(src, []).utilities).toEqual([]);
  });
  it("catches hexes unless allow-listed", () => {
    expect(scanFile('color: "#0A0A0F"; fill="#5E6AD2"', [/#5E6AD2/]).hexes).toEqual(["#0A0A0F"]);
  });
  it("catches ink-4 as a text colour in both syntaxes", () => {
    expect(scanFile('text-(--ink-4) color: var(--ink-4)', []).ink4).toHaveLength(2);
  });
  it("catches a step size without the length hint", () => {
    expect(scanFile("text-(--step-2)", []).unhintedStep).toEqual(["text-(--step"]);
    expect(scanFile("text-(length:--step-2)", []).unhintedStep).toEqual([]);
  });
  it("catches rgba literals unless they are the kit's ink or paper", () => {
    const src = 'background: "rgba(139,92,246,0.10)"; boxShadow: "0 1px 2px rgba(28,26,23,.04)"; background:rgba(251,250,248,.9); rgba(255,255,255,0.25)';
    expect(scanFile(src, []).rgba).toEqual(["rgba(139,92,246,0.10)", "rgba(255,255,255,0.25)"]);
    expect(scanFile(src, [/rgba\(255/]).rgba).toEqual(["rgba(139,92,246,0.10)"]);
  });
  it("exposes the theme-write and span-click patterns", () => {
    expect("document.documentElement.dataset.theme = 'x'").toMatch(PATTERNS.DATASET_THEME);
    expect('<html data-theme="editorial">').toMatch(PATTERNS.DATASET_THEME);
    expect('html[data-theme="editorial"] .btn{}').not.toMatch(PATTERNS.DATASET_THEME);
    expect("<span onClick={f}>").toMatch(PATTERNS.SPAN_ONCLICK);
    expect('className="border-l-2"').toMatch(PATTERNS.LEFT_BORDER);
    expect("borderLeft: '2px solid'").toMatch(PATTERNS.LEFT_BORDER);
  });
});
