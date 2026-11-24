import { describe, it, expect } from "vitest";
import { initiativeStatusTone, initiativeStatusLabel } from "./initiative-status-tone";

describe("initiativeStatusTone", () => {
  it("maps each enum to a Pill tone", () => {
    expect(initiativeStatusTone("not_started")).toBe("neutral");
    expect(initiativeStatusTone("in_progress")).toBe("violet");
    expect(initiativeStatusTone("blocked")).toBe("red");
    expect(initiativeStatusTone("completed")).toBe("green");
    expect(initiativeStatusTone("cancelled")).toBe("neutral");
  });

  it("maps each enum to its UI label (NOT the enum value)", () => {
    expect(initiativeStatusLabel("not_started")).toBe("Planned");
    expect(initiativeStatusLabel("in_progress")).toBe("Active");
    expect(initiativeStatusLabel("blocked")).toBe("Blocked");
    expect(initiativeStatusLabel("completed")).toBe("Completed");
    expect(initiativeStatusLabel("cancelled")).toBe("Cancelled");
  });
});
