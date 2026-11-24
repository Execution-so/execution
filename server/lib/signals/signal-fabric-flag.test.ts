import { describe, it, expect, afterEach } from "vitest";
import { isSignalFabricEnabled } from "./signal-fabric-flag";

describe("isSignalFabricEnabled", () => {
  const prev = process.env.PACE_SIGNAL_FABRIC_ENABLED;
  afterEach(() => { process.env.PACE_SIGNAL_FABRIC_ENABLED = prev; });
  it("is false by default", () => {
    delete process.env.PACE_SIGNAL_FABRIC_ENABLED;
    expect(isSignalFabricEnabled()).toBe(false);
  });
  it("is true only for the exact string 'true'", () => {
    process.env.PACE_SIGNAL_FABRIC_ENABLED = "true";
    expect(isSignalFabricEnabled()).toBe(true);
    process.env.PACE_SIGNAL_FABRIC_ENABLED = "1";
    expect(isSignalFabricEnabled()).toBe(false);
  });
});
