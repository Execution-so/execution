import { describe, it, expect } from "vitest";
import {
  workspaceToday,
  firstCycleStart,
  cycleEnd,
  nextCycleStart,
  stretchedCycleEnd,
  isTimeZone,
} from "./cycles";
import { isoDate } from "@shared/tasks";

describe("cycle date math", () => {
  it("firstCycleStart finds the most recent start day", () => {
    expect(firstCycleStart("2026-11-26", 1)).toBe("2026-11-23");
    expect(firstCycleStart("2026-11-23", 1)).toBe("2026-11-23");
    expect(firstCycleStart("2026-11-29", 1)).toBe("2026-11-23");
  });
  it("cycleEnd adds weeks minus a day", () => {
    expect(cycleEnd("2026-11-23", 2)).toBe("2026-12-06");
    expect(cycleEnd("2026-11-23", 1)).toBe("2026-11-29");
  });
  it("nextCycleStart is the day after", () => {
    expect(nextCycleStart("2026-12-06")).toBe("2026-12-07");
  });
  it("stretchedCycleEnd runs to the day before the new start day", () => {
    expect(stretchedCycleEnd("2026-12-07", 2, 3)).toBe("2026-12-22");
    expect(stretchedCycleEnd("2026-12-07", 2, 1)).toBe("2026-12-20");
  });
  it("uses the workspace date at the boundary", () => {
    const now = new Date("2026-11-22T22:30:00Z");
    expect(workspaceToday(now, "Asia/Amman")).toBe("2026-11-23");
    expect(workspaceToday(now, "UTC")).toBe("2026-11-22");
  });
});

describe("input checks", () => {
  it("isTimeZone knows IANA zones and refuses the rest", () => {
    expect(isTimeZone("Asia/Amman")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("GMT+3 Amman")).toBe(false);
  });
  it("isoDate takes real calendar days only", () => {
    expect(isoDate.safeParse("2026-02-28").success).toBe(true);
    expect(isoDate.safeParse("2028-02-29").success).toBe(true);
    expect(isoDate.safeParse("2026-02-29").success).toBe(false);
    expect(isoDate.safeParse("2026-13-45").success).toBe(false);
    expect(isoDate.safeParse("26-1-1").success).toBe(false);
  });
});
