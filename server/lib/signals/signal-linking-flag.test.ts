import { describe, it, expect, afterEach } from "vitest";
import { isSignalLinkingEnabled } from "./signal-linking-flag";

describe("isSignalLinkingEnabled", () => {
  const orig = process.env.PACE_SIGNAL_LINKING_ENABLED;
  afterEach(() => { process.env.PACE_SIGNAL_LINKING_ENABLED = orig; });

  it("is false by default", () => {
    delete process.env.PACE_SIGNAL_LINKING_ENABLED;
    expect(isSignalLinkingEnabled()).toBe(false);
  });
  it("is true only when exactly 'true'", () => {
    process.env.PACE_SIGNAL_LINKING_ENABLED = "true";
    expect(isSignalLinkingEnabled()).toBe(true);
    process.env.PACE_SIGNAL_LINKING_ENABLED = "1";
    expect(isSignalLinkingEnabled()).toBe(false);
  });
});
