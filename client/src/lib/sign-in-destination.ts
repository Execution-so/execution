interface LandingWorkspace {
  id: string;
  role?: string;
  onboardingCompleted?: boolean;
}

/**
 * Where a sign in lands. The workspace it lands in is the saved one, else the
 * first (as AuthContext picks it). Only that workspace's owner, while it has
 * not finished onboarding, goes to the creator interview; everyone else, a
 * member who joined someone else's workspace included, goes to the dashboard.
 */
export function signInDestination(workspaces: LandingWorkspace[], savedId: string | null): "/onboarding" | "/dashboard" {
  const landing = workspaces.find((w) => w.id === savedId) ?? workspaces[0];
  return landing?.role === "owner" && landing.onboardingCompleted === false ? "/onboarding" : "/dashboard";
}
