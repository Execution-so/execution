/**
 * Lock the PROPOSED_ACTION_EXPIRY_MS value. Bumping this affects every
 * agent-action proposal producer's expiresAt — be deliberate. If you change
 * the number, update this test AND search for any code that compared
 * action.expiresAt against a hardcoded threshold (notably narrative storage
 * derivedActionStatus expiry checks).
 */
import { describe, it, expect } from "vitest";
import { PROPOSED_ACTION_EXPIRY_MS } from "./constants";

describe("PROPOSED_ACTION_EXPIRY_MS", () => {
  it("is 48 hours in milliseconds", () => {
    expect(PROPOSED_ACTION_EXPIRY_MS).toBe(48 * 60 * 60 * 1000);
    expect(PROPOSED_ACTION_EXPIRY_MS).toBe(172_800_000);
  });
});
