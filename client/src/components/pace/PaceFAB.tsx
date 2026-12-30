import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Sparkles } from "lucide-react";
import { usePace } from "@/layouts/AppLayout";
import { usePaceInsightsFeed } from "@/hooks/use-pace-insights-feed";
import { usePaceEnabled } from "@/hooks/use-pace-enabled";
import { useOverlayOpen } from "@/hooks/use-overlay-open";

const PULSE_DURATION_MS = 1200;

/**
 * The 56px round, --ink-1 circle "talk to Pace" button at the bottom-
 * right of every redesigned screen.
 *
 * Always-on heartbeat (`pace-fab-heartbeat`): a continuous breathing glow on
 * the box-shadow so the FAB reads as "Pace is alive" rather than a static
 * affordance. Cheap to animate (shadow only, no layout reflow).
 *
 * Notification dot when `usePaceInsightsFeed` reports `count > 0`. On count
 * INCREMENT (not on decrease, not on initial load) a one-shot transform
 * pulse layers on top of the heartbeat to grab the user's attention.
 *
 * Click always opens the chat panel - the dot is just an indicator, not a
 * deep-link target. (Earlier design routed count>0 clicks to /pace/insights;
 * reverted 2026-05-13 because users expected the FAB to be a single
 * predictable affordance.)
 *
 * `hidden` lets the parent (AppLayout) suppress the FAB while the KR
 * slide-over is open - competing UI in the same screen quadrant.
 *
 * Also hides itself whenever `document.body.dataset.overlayOpen === "1"`
 * (the mobile nav drawer, a shadcn Sheet) via `useOverlayOpen` - any
 * full-screen overlay competes for the same bottom-right real estate.
 */
export function PaceFAB({ hidden = false }: { hidden?: boolean }) {
  const [location] = useLocation();
  const { openChat } = usePace();
  const { data } = usePaceInsightsFeed();
  const count = data?.count ?? 0;
  const paceEnabled = usePaceEnabled();
  const overlayOpen = useOverlayOpen();

  const [isPulsing, setIsPulsing] = useState(false);
  // Track the prior count across renders without reading on first mount.
  const prevCountRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = count;
    // First render: don't pulse - we don't know whether the count is "new"
    // (page refresh would falsely look like an increment from 0 -> N).
    if (prev === null) return;
    if (count > prev) {
      setIsPulsing(true);
      const t = setTimeout(() => setIsPulsing(false), PULSE_DURATION_MS);
      return () => clearTimeout(t);
    }
  }, [count]);

  // Hide on /pace (the full-page chat), on /pace/insights (the deep-link
  // feed page - no need for a duplicate affordance on the page about Pace),
  // when the parent says so (KR slide-over), or when Pace is disabled.
  // NOTE: this early-return MUST sit AFTER all hook calls (rules-of-hooks).
  if (
    hidden ||
    overlayOpen ||
    location === "/pace" ||
    location === "/pace/insights" ||
    !paceEnabled
  ) {
    return null;
  }

  const dotVisible = count > 0;

  return (
    <button
      type="button"
      aria-label={
        count > 0
          ? `Open Pace (${count} new insight${count === 1 ? "" : "s"})`
          : "Open Pace"
      }
      data-testid="pace-fab"
      data-tour-anchor="pace-fab"
      onClick={() => openChat()}
      data-pulsing={isPulsing ? "1" : "0"}
      className={location.startsWith("/plans/") ? "fab max-md:!hidden" : "fab"}
    >
      <Sparkles size={22} aria-hidden="true" />
      {dotVisible && <span className="dot" data-testid="pace-fab-dot" aria-hidden />}
    </button>
  );
}
