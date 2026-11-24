import { describe, it, expect } from "vitest";
import { hashIp } from "./ip-hash";

describe("hashIp", () => {
  it("produces the same hash for the same IP within the same UTC day", () => {
    const a = hashIp("1.2.3.4", new Date("2026-05-12T03:00:00Z"));
    const b = hashIp("1.2.3.4", new Date("2026-05-12T23:00:00Z"));
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
  });

  it("produces a different hash on the next UTC day", () => {
    const a = hashIp("1.2.3.4", new Date("2026-05-12T23:00:00Z"));
    const b = hashIp("1.2.3.4", new Date("2026-05-13T00:00:01Z"));
    expect(a).not.toBe(b);
  });

  it("returns null for empty input", () => {
    expect(hashIp(undefined, new Date())).toBeNull();
    expect(hashIp("", new Date())).toBeNull();
  });
});
