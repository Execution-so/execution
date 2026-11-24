/**
 * Pure gating logic for the v2 first-time tour (A7).
 *
 * The tour fires once, on /dashboard, after the user has finished Pace's
 * conversational onboarding. It must NEVER re-trigger after dismissal -
 * `tourCompletedAt` is the durable signal of "user has seen it" (a real
 * ISO timestamp) or "user wants to replay" (null after Settings replay).
 */
export type TourVisibilityInput = {
  workspaceOnboardingCompleted: boolean | undefined;
  userTourCompletedAt: string | null | undefined;
  location: string;
};

/**
 * The dashboard root `/dashboard` redirects to `/dashboard/momentum` in
 * Dashboard v3 (Task 29). Allow the bare redirect URL plus the post-redirect
 * URL plus the legacy `/dashboard/strategy` redirect target so external
 * bookmarks landing on the old path still trigger the tour after redirecting.
 */
const TOUR_PATHS: ReadonlySet<string> = new Set([
  "/dashboard",
  "/dashboard/momentum",
  "/dashboard/strategy",
]);

export function shouldShowTour(input: TourVisibilityInput): boolean {
  if (input.workspaceOnboardingCompleted !== true) return false;
  if (input.userTourCompletedAt != null) return false;
  if (!TOUR_PATHS.has(input.location)) return false;
  return true;
}
