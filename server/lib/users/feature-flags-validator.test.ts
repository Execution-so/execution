import { describe, it, expect } from "vitest";
import { validateFeatureFlagsPatch } from "./feature-flags-validator";

describe("validateFeatureFlagsPatch", () => {
  it("rejects null body", () => {
    const result = validateFeatureFlagsPatch(null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/JSON object/i);
  });

  it("rejects array body", () => {
    const result = validateFeatureFlagsPatch([]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/JSON object/i);
  });

  it("rejects empty object (no valid keys provided)", () => {
    const result = validateFeatureFlagsPatch({});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/No valid preference keys/i);
  });

  it("rejects unknown keys only (still no valid keys)", () => {
    const result = validateFeatureFlagsPatch({ unknownKey: true, anotherBad: false });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/No valid preference keys/i);
  });

  it("rejects non-boolean value for showAllRoadmapDependencies", () => {
    const result = validateFeatureFlagsPatch({ showAllRoadmapDependencies: "yes" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("showAllRoadmapDependencies");
    if (!result.ok) expect(result.error).toContain("boolean");
  });

  it("rejects non-boolean value for roadmapRightClickHintSeen", () => {
    const result = validateFeatureFlagsPatch({ roadmapRightClickHintSeen: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("roadmapRightClickHintSeen");
    if (!result.ok) expect(result.error).toContain("boolean");
  });

  it("accepts showAllRoadmapDependencies = true", () => {
    const result = validateFeatureFlagsPatch({ showAllRoadmapDependencies: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch.showAllRoadmapDependencies).toBe(true);
  });

  it("accepts roadmapRightClickHintSeen = false", () => {
    const result = validateFeatureFlagsPatch({ roadmapRightClickHintSeen: false });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch.roadmapRightClickHintSeen).toBe(false);
  });

  it("accepts both keys together", () => {
    const result = validateFeatureFlagsPatch({
      showAllRoadmapDependencies: false,
      roadmapRightClickHintSeen: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.patch.showAllRoadmapDependencies).toBe(false);
      expect(result.patch.roadmapRightClickHintSeen).toBe(true);
    }
  });

  // protects=Don't show this again on the where we left off card is a stored preference, boolean only;
  // fails_when=the key is missing from FEATURE_FLAG_KEYS (dropped as unknown) or a non-boolean passes.
  it("accepts paceWhereWereWeOff as a boolean and refuses any other value", () => {
    const on = validateFeatureFlagsPatch({ paceWhereWereWeOff: true });
    expect(on).toEqual({ ok: true, patch: { paceWhereWereWeOff: true } });
    expect(validateFeatureFlagsPatch({ paceWhereWereWeOff: false })).toEqual({ ok: true, patch: { paceWhereWereWeOff: false } });
    const bad = validateFeatureFlagsPatch({ paceWhereWereWeOff: "true" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("paceWhereWereWeOff must be boolean");
  });

  it("silently ignores unknown keys alongside valid ones (valid keys extracted only)", () => {
    const result = validateFeatureFlagsPatch({
      showAllRoadmapDependencies: true,
      someUnknownKey: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.patch.showAllRoadmapDependencies).toBe(true);
      expect("someUnknownKey" in result.patch).toBe(false);
    }
  });
});
