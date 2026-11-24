import { describe, it, expect } from "vitest";
import {
  type Screen,
  STEP_FOR_SCREEN,
  TOTAL_STEPS,
  STEP_PILL_COPY,
  CONNECT_SKIP_LINK_COPY,
  nextScreenAfterConnect,
} from "./stepper";

const ALL_SCREENS: Screen[] = ["conversation", "connect", "reading", "processing", "success"];

describe("stepper contract", () => {
  it("STEP_FOR_SCREEN is total over the 5-member Screen union", () => {
    expect(Object.keys(STEP_FOR_SCREEN).sort()).toEqual([...ALL_SCREENS].sort());
    for (const s of ALL_SCREENS) {
      expect(STEP_FOR_SCREEN[s]).toBeGreaterThanOrEqual(1);
      expect(STEP_FOR_SCREEN[s]).toBeLessThanOrEqual(TOTAL_STEPS);
    }
  });

  it("maps the locked step numbers (processing AND success are both step 4)", () => {
    expect(STEP_FOR_SCREEN.conversation).toBe(1);
    expect(STEP_FOR_SCREEN.connect).toBe(2);
    expect(STEP_FOR_SCREEN.reading).toBe(3);
    expect(STEP_FOR_SCREEN.processing).toBe(4);
    expect(STEP_FOR_SCREEN.success).toBe(4);
    expect(TOTAL_STEPS).toBe(4);
  });

  it("nextScreenAfterConnect: 0 tools → processing (skip reading), ≥1 → reading", () => {
    expect(nextScreenAfterConnect(0)).toBe("processing");
    expect(nextScreenAfterConnect(1)).toBe("reading");
    expect(nextScreenAfterConnect(4)).toBe("reading");
  });

  it("locks the Part-3 step pill copy", () => {
    expect(STEP_PILL_COPY.connect).toBe("Setup · step 2 of 4");
    expect(STEP_PILL_COPY.reading).toBe("Reading your data · step 3 of 4");
    expect(CONNECT_SKIP_LINK_COPY).toBe("Skip for now");
  });
});
