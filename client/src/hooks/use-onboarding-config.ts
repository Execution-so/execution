import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";

export interface OnboardingConfig {
  connectReadingEnabled: boolean;
  composioConnectEnabled: boolean;
  /**
   * Cold-start signal engine master flag (COLD_START_SIGNAL_ENGINE_ENABLED).
   * Defaults false server-side. When true (and a conversationId exists) the
   * reading screen mounts the signal-reading flow; otherwise the legacy
   * OnboardingReadingAuto interstitial runs (flag-off parity).
   */
  signalEngineEnabled: boolean;
  /** Self-hosted installs only: onboarding offers "Start with sample data". */
  sampleDataAvailable?: boolean;
  /** False when neither the server nor the workspace has a usable AI key. */
  aiConfigured?: boolean;
}

/**
 * GET /api/onboarding/config - fetched once on mount, cached forever (flags
 * don't change mid-session). Returns undefined while pending; the orchestrator
 * HOLDS on undefined (never treats a pending config as "skip") and fails-closed
 * to the Part-2 auto-skip on error.
 */
export function useOnboardingConfig(workspaceId: string | undefined) {
  const { accessToken } = useAuth();
  return useQuery<OnboardingConfig>({
    queryKey: ["onboarding-config", workspaceId],
    enabled: Boolean(workspaceId),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
    queryFn: async () => {
      const res = await fetch("/api/onboarding/config", {
        headers: {
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          "x-workspace-id": workspaceId!,
          "Content-Type": "application/json",
        },
      });
      if (!res.ok) throw new Error(`config ${res.status}`);
      return (await res.json()).data as OnboardingConfig;
    },
  });
}
