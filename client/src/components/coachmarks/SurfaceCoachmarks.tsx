import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import posthog from "posthog-js";
import { useAuth } from "@/context/AuthContext";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { AnchoredCoachmarkCard } from "./AnchoredCoachmarkCard";
import { SURFACE_CONFIGS, type SurfaceSlug } from "./coachmark-config";
import { shouldShowCoachmark } from "./visibility";

type SurfaceCoachmarksProps = {
  /**
   * Whether the global FirstTimeTour is currently visible. Wired from
   * AppLayout where both components are mounted side-by-side.
   * Default false in tests where this prop is omitted.
   */
  firstTimeTourVisible?: boolean;
};

export function SurfaceCoachmarks({ firstTimeTourVisible = false }: SurfaceCoachmarksProps = {}) {
  const { user, currentWorkspace } = useAuth();
  const [location] = useLocation();
  const { setPref } = useUserPrefs();
  const [completing, setCompleting] = useState(false);

  // Track which surface (if any) is currently visible - used by the
  // auto-dismiss-on-navigate effect to silently mark the previous card
  // as seen when the user moves to another route without clicking dismiss.
  const visibleSurfaceRef = useRef<SurfaceSlug | null>(null);
  const userRef = useRef(user);
  userRef.current = user;

  const persistSeen = useCallback(
    async (surface: SurfaceSlug, dismissedVia: "user" | "navigate") => {
      try {
        const next = { ...(userRef.current?.coachmarksSeen ?? {}), [surface]: new Date().toISOString() };
        await setPref("coachmarksSeen", next);
        posthog.capture(
          dismissedVia === "navigate" ? "coachmark_dismissed_on_navigate" : "coachmark_dismissed",
          { surface },
        );
      } catch {
        // useUserPrefs surfaces a toast; on next visit the card re-fires.
      }
    },
    [setPref],
  );

  const result = completing
    ? { show: false as const }
    : shouldShowCoachmark({
        workspaceOnboardingCompleted: currentWorkspace?.onboardingCompleted,
        userTourCompletedAt: user?.tourCompletedAt,
        userCoachmarksSeen: user?.coachmarksSeen,
        location,
        firstTimeTourVisible,
      });

  // Auto-dismiss-on-navigate. When location changes and a card was previously
  // visible on a different surface, silently mark that previous surface as
  // seen. Don't fire if the new location matches the same surface (e.g.,
  // /plans → /plans/abc-123 stays inside the `plans` surface group).
  useEffect(() => {
    const prev = visibleSurfaceRef.current;
    const next = result.show ? result.surface : null;
    if (prev && prev !== next) {
      void persistSeen(prev, "navigate");
    }
    visibleSurfaceRef.current = next;
    // Reset the local-completing flag when the surface changes - the new
    // surface is its own decision.
    if (prev !== next) setCompleting(false);
  }, [location, result, persistSeen]);

  const dismiss = useCallback(async () => {
    if (!result.show) return;
    const surface = result.surface;
    setCompleting(true);
    visibleSurfaceRef.current = null;
    await persistSeen(surface, "user");
  }, [result, persistSeen]);

  if (!result.show) return null;

  const cfg = SURFACE_CONFIGS.find((s) => s.slug === result.surface);
  if (!cfg) return null;

  return (
    <CoachmarkRender cfg={cfg} onDismiss={() => void dismiss()} />
  );
}

// Inner render component - separates the `coachmark_shown` telemetry
// behind a `useEffect` so it fires exactly once per surface-mount, not
// on every render of the parent. Without this split, the telemetry
// would double-fire under React StrictMode and re-fire on every
// parent re-render. The dismiss handler is passed as a prop and used
// directly (NOT a `dismiss()` reference - that's the parent's scope).
function CoachmarkRender({
  cfg,
  onDismiss,
}: {
  cfg: (typeof SURFACE_CONFIGS)[number];
  onDismiss: () => void;
}) {
  useEffect(() => {
    posthog.capture("coachmark_shown", { surface: cfg.slug });
  }, [cfg.slug]);

  return (
    <AnchoredCoachmarkCard
      anchor={cfg.anchor}
      anchorAttr="data-coachmark-anchor"
      placement={cfg.placement}
      pulse={false}
      title={cfg.title}
      body={cfg.body}
      primaryLabel="Got it"
      secondaryLabel="Skip"
      onPrimary={onDismiss}
      onSecondary={onDismiss}
      learnMoreHref={cfg.learnMoreHref}
      testIdPrefix={`surface-coachmark-${cfg.slug}`}
    />
  );
}
