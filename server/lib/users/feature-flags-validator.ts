export const FEATURE_FLAG_KEYS = [
  "showAllRoadmapDependencies",
  "roadmapRightClickHintSeen",
  "paceWhereWereWeOff",
] as const;

export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number];

export type FeatureFlagsPatch = Record<FeatureFlagKey, boolean>;

// Unknown keys are silently dropped (vs. validatePreferencesUpdate which rejects
// them) — clients on stale builds with new flag names should still succeed.
export function validateFeatureFlagsPatch(
  body: unknown,
): { ok: true; patch: Record<FeatureFlagKey, boolean> } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }
  const patch: Partial<Record<FeatureFlagKey, boolean>> = {};
  for (const key of FEATURE_FLAG_KEYS) {
    if (key in (body as Record<string, unknown>)) {
      const val = (body as Record<string, unknown>)[key];
      if (typeof val !== "boolean") {
        return { ok: false, error: `${key} must be boolean` };
      }
      patch[key] = val;
    }
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No valid preference keys provided" };
  }
  return { ok: true, patch: patch as Record<FeatureFlagKey, boolean> };
}
