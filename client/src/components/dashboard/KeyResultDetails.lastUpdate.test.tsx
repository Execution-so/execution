import { describe, it, expect } from "vitest";
import { pickLastCheckin } from "./KeyResultDetails";

describe("pickLastCheckin", () => {
  it("returns the NEWEST check-in from a desc(createdAt) list (newest first)", () => {
    const checkins = [
      { id: "c_new", createdAt: "2026-05-20T00:00:00Z" },
      { id: "c_old", createdAt: "2026-01-01T00:00:00Z" },
    ] as any[];
    expect(pickLastCheckin(checkins)?.id).toBe("c_new");
  });
  it("returns null on empty", () => {
    expect(pickLastCheckin([])).toBeNull();
  });
});
