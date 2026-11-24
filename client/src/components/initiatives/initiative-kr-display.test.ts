import { describe, it, expect } from "vitest";
import { truncateKrTitle, formatKrTitleWithOverflow } from "./initiative-kr-display";

describe("truncateKrTitle", () => {
  it("returns the original title when shorter than the cap", () => {
    expect(truncateKrTitle("Increase MAU", 40)).toBe("Increase MAU");
  });

  it("truncates and appends a single-character ellipsis when over the cap", () => {
    const long = "Increase weekly active users in the SMB segment by 30%";
    const result = truncateKrTitle(long, 40);
    expect(result.endsWith("…")).toBe(true);
    expect(result.length).toBeLessThanOrEqual(41); // 40 chars + 1 ellipsis
  });

  it("strips trailing whitespace before the ellipsis", () => {
    const title = "Increase weekly active users by twenty percent across";
    const result = truncateKrTitle(title, 40);
    expect(result).not.toMatch(/ …$/);
  });
});

describe("formatKrTitleWithOverflow", () => {
  it("returns the bare title when only one KR is linked", () => {
    expect(formatKrTitleWithOverflow("Increase MAU", 1)).toBe("Increase MAU");
  });

  it("returns the bare title when no KRs are linked", () => {
    expect(formatKrTitleWithOverflow("Increase MAU", 0)).toBe("Increase MAU");
  });

  it("appends `+N-1` when multiple KRs are linked", () => {
    expect(formatKrTitleWithOverflow("Increase MAU", 3)).toBe("Increase MAU +2");
    expect(formatKrTitleWithOverflow("Increase MAU", 2)).toBe("Increase MAU +1");
  });
});
