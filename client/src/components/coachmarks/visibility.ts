import { SURFACE_CONFIGS, type SurfaceConfig, type SurfaceSlug } from "./coachmark-config";

function matchPattern(pattern: SurfaceConfig["routePatterns"][number], location: string): boolean {
  if (pattern.kind === "exact") return location === pattern.path;
  // prefix-id: match `/<basePath>` exactly OR `/<basePath>/<single-segment>`;
  // detail-id: only the second. The single-segment constraint prevents
  // `/plans/foo/bar` from matching.
  const base = pattern.basePath;
  if (location === base) return pattern.kind === "prefix-id";
  if (!location.startsWith(`${base}/`)) return false;
  const rest = location.slice(base.length + 1);
  return rest.length > 0 && !rest.includes("/");
}

export function matchSurfaceFromLocation(location: string): SurfaceSlug | null {
  for (const cfg of SURFACE_CONFIGS) {
    for (const pattern of cfg.routePatterns) {
      if (matchPattern(pattern, location)) return cfg.slug;
    }
  }
  return null;
}

export type CoachmarkVisibilityInput = {
  workspaceOnboardingCompleted: boolean | undefined;
  userTourCompletedAt: string | null | undefined;
  userCoachmarksSeen: Record<string, string | null> | undefined;
  location: string;
  firstTimeTourVisible: boolean;
};

export type CoachmarkVisibilityResult =
  | { show: false }
  | { show: true; surface: SurfaceSlug };

export function shouldShowCoachmark(input: CoachmarkVisibilityInput): CoachmarkVisibilityResult {
  if (input.workspaceOnboardingCompleted !== true) return { show: false };
  if (input.userTourCompletedAt == null) return { show: false };
  if (input.firstTimeTourVisible) return { show: false };
  // Wait for the auth-me round-trip - until coachmarksSeen is populated on
  // the user record, we can't tell whether this is a fresh user or a
  // veteran whose backfilled value is in flight. Returning `false` here
  // prevents a flash of coachmark for veterans.
  if (input.userCoachmarksSeen === undefined) return { show: false };
  const surface = matchSurfaceFromLocation(input.location);
  if (surface == null) return { show: false };
  const seen = input.userCoachmarksSeen[surface];
  if (seen != null) return { show: false };
  return { show: true, surface };
}
