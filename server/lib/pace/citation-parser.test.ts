import { describe, it, expect } from "vitest";
import { extractCitationsFromFinalText } from "./citation-parser";

describe("extractCitationsFromFinalText", () => {
  it("happy path: well-formed footer parses + strips block", () => {
    const input = `Sales dropped 12% [1] while velocity rose 8% [2].

<pace-citations>
[{"ref":1,"row_id":"df_abc123"},{"ref":2,"row_id":"GV-42"}]
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toBe("Sales dropped 12% [1] while velocity rose 8% [2].");
    expect(result.parsedCitations).toEqual([
      { ref: 1, row_id: "df_abc123" },
      { ref: 2, row_id: "GV-42" },
    ]);
  });

  it("no footer: returns text unchanged + empty citations", () => {
    const input = "Sales dropped 12%.";
    expect(extractCitationsFromFinalText(input)).toEqual({
      cleanedText: input, parsedCitations: [],
    });
  });

  it("malformed JSON: ALWAYS strips block + empty citations (codex F7)", () => {
    const input = `Sales [1].

<pace-citations>
[{"ref":1,"row_id":"abc"
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toBe("Sales [1].");
    expect(result.parsedCitations).toEqual([]);
  });

  it("multiple blocks: takes last, strips all", () => {
    const input = `First [1].

<pace-citations>
[{"ref":1,"row_id":"old"}]
</pace-citations>

Then [2].

<pace-citations>
[{"ref":2,"row_id":"GV-42"}]
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toBe("First [1].\n\nThen [2].");
    expect(result.parsedCitations).toEqual([{ ref: 2, row_id: "GV-42" }]);
  });

  it("refs without footer: empty citations, text unchanged", () => {
    const input = "Sales [1] rose [2].";
    expect(extractCitationsFromFinalText(input)).toEqual({
      cleanedText: input, parsedCitations: [],
    });
  });

  it("empty citations array: strips block, returns empty", () => {
    const input = `Body.

<pace-citations>
[]
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toBe("Body.");
    expect(result.parsedCitations).toEqual([]);
  });

  it("100KB+ input: completes in <100ms", () => {
    const filler = "lorem ipsum dolor sit amet ".repeat(4000);
    const input = `${filler}[1]

<pace-citations>
[{"ref":1,"row_id":"GV-42"}]
</pace-citations>`;
    const t0 = Date.now();
    const result = extractCitationsFromFinalText(input);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(result.parsedCitations).toEqual([{ ref: 1, row_id: "GV-42" }]);
  });

  it("unicode + RTL: parses correctly", () => {
    const input = `العربية [1] and 中文 [2].

<pace-citations>
[{"ref":1,"row_id":"row_arab"},{"ref":2,"row_id":"row_zh"}]
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toContain("العربية");
    expect(result.cleanedText).toContain("中文");
    expect(result.parsedCitations).toHaveLength(2);
  });

  it("null/missing row_id: filters that entry, keeps valid ones", () => {
    const input = `Body [1] [2].

<pace-citations>
[{"ref":1,"row_id":null},{"ref":2,"row_id":"GV-42"}]
</pace-citations>`;
    const result = extractCitationsFromFinalText(input);
    expect(result.cleanedText).toBe("Body [1] [2].");
    expect(result.parsedCitations).toEqual([{ ref: 2, row_id: "GV-42" }]);
  });
});
