import { describe, it, expect, afterEach } from "vitest";
import { isConnectReadingEnabled } from "./connect-reading-flag";

afterEach(() => {
  delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
});

describe("isConnectReadingEnabled", () => {
  it("is false by default (flag unset)", () => {
    delete process.env.ONBOARDING_CONNECT_READING_ENABLED;
    expect(isConnectReadingEnabled()).toBe(false);
  });

  it("is true only for the exact string 'true'", () => {
    process.env.ONBOARDING_CONNECT_READING_ENABLED = "true";
    expect(isConnectReadingEnabled()).toBe(true);
    process.env.ONBOARDING_CONNECT_READING_ENABLED = "1";
    expect(isConnectReadingEnabled()).toBe(false);
    process.env.ONBOARDING_CONNECT_READING_ENABLED = "TRUE";
    expect(isConnectReadingEnabled()).toBe(false);
  });
});
