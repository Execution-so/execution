import { useCallback, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { AnchoredCoachmarkCard, computeCardPosition } from "@/components/coachmarks/AnchoredCoachmarkCard";
import { shouldShowTour } from "./tour-visibility";
import { editionNav } from "@/edition";

// Re-export so existing tests can `import { computeCardPosition } from "./FirstTimeTour"`.
export { computeCardPosition };

type Placement = "below" | "above" | "right" | "above-left";

type TourStep = {
  anchor: string;
  title: string;
  body: string;
  placement: Placement;
  pulse?: boolean;
};

// 4-step tour. The ⌘K palette step was originally cut in A7 (no global
// keyboard listener at the time) but restored in C-2a Task 5 once the
// Command Palette + global listener shipped.
const STEPS: ReadonlyArray<TourStep> = [
  {
    anchor: "momentum-header",
    title: "Welcome to Momentum",
    body: "This is your Monday morning view. Pace scans your work and surfaces what needs you.",
    placement: "below",
  },
  {
    anchor: "drift-nav",
    title: "Drift Radar",
    // No time claim (T13 copy audit): a new initiative sits in a 7 day grace
    // window before any drift finding is built.
    body: "Pace reads activity on your initiatives and shows which ones are drifting from their Key Results.",
    placement: "right",
    pulse: true,
  },
  {
    anchor: "pace-fab",
    title: "Talk to Pace",
    body: "Click the sparkle to ask Pace anything. Pace knows your goals, commits, and team activity.",
    placement: "above-left",
    pulse: true,
  },
  {
    anchor: "topbar",
    title: "Press ⌘K to jump anywhere",
    body: "The command palette is your fastest path. Search any plan, initiative, or page - Pace's chat is one keystroke away too.",
    placement: "below",
  },
];

export function FirstTimeTour() {
  const { user, currentWorkspace } = useAuth();
  const [location] = useLocation();
  const { setPref } = useUserPrefs();
  const [requestedStep, setStepIdx] = useState(0);
  const [completing, setCompleting] = useState(false);

  const visible =
    !completing &&
    shouldShowTour({
      workspaceOnboardingCompleted: currentWorkspace?.onboardingCompleted,
      userTourCompletedAt: user?.tourCompletedAt,
      location,
    });

  // The Drift Radar stop needs its sidebar item: an edition or a plan without
  // the radar has none, so the tour skips it.
  const driftNav =
    currentWorkspace?.features?.driftRadarBasic !== false && editionNav.some((i) => i.href === "/drift-radar");
  const [started, setStarted] = useState(false);
  const compact = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;
  const steps = STEPS.filter(s => (s.anchor !== "drift-nav" || (driftNav && !compact)) && (s.anchor !== "topbar" || !compact));
  const total = steps.length;
  const stepIdx = Math.min(requestedStep, total - 1);
  const step = steps[stepIdx];

  const complete = useCallback(async () => {
    setCompleting(true);
    try {
      await setPref("tourCompletedAt", new Date().toISOString());
    } catch {
      // useUserPrefs already surfaces a toast on failure. Re-show on next mount.
      setCompleting(false);
    }
  }, [setPref]);

  const next = useCallback(() => {
    if (stepIdx < total - 1) {
      setStepIdx((i) => i + 1);
    } else {
      void complete();
    }
  }, [stepIdx, total, complete]);

  if (!visible) return null;
  if (!started) return (
    <div className="flex items-center justify-center gap-3 py-2">
      <button type="button" className="btn btn-line btn-sm" onClick={() => setStarted(true)}>Take a quick tour</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void complete()}>Skip tour</button>
    </div>
  );

  return (
    <AnchoredCoachmarkCard
      anchor={step.anchor}
      anchorAttr="data-tour-anchor"
      placement={step.placement}
      pulse={step.pulse ?? false}
      step={{ idx: stepIdx, total }}
      stepCounterPrefix="Pace Tour"
      title={step.title}
      body={step.body}
      primaryLabel={stepIdx === total - 1 ? "Got it" : "Next"}
      secondaryLabel="Skip"
      onPrimary={next}
      onSecondary={() => void complete()}
      testIdPrefix="first-time-tour"
    />
  );
}
