import { describe, expect, it } from "vitest";

describe("client test harness", () => {
  it("vitest + jsdom is wired up", () => {
    expect(typeof window).toBe("object");
    expect(typeof document).toBe("object");
  });
});
