import { Link } from "wouter";
import { tasksCopy as copy } from "@/lib/copy/tasks";
import { parseDateOnly } from "@/lib/date-only";
import type { CycleView } from "@shared/tasks";

/** "2026-11-24" -> "Nov 24" on the viewer's calendar. */
const day = (iso: string) => parseDateOnly(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * The one-line cycle caption under the title (DD1). With cycles off, a team lead
 * or admin sees where to turn them on (DD4); everyone else sees nothing.
 */
export function CycleHeader({
  cycle,
  cyclesOn,
  canSetUp,
  teamKey,
  teamId,
  unlinkedHref,
}: {
  cycle: CycleView | null | undefined;
  cyclesOn: boolean;
  canSetUp: boolean;
  teamKey: string;
  teamId: string;
  /** This page with initiative=none, so the count is a filter. */
  unlinkedHref: string;
}) {
  if (!cyclesOn) {
    if (!canSetUp) return null;
    return (
      <p className="caption">
        {copy.cycle.off(teamKey)}{" "}
        <Link href={`/settings?section=teams&team=${teamId}`} className="underline">
          {copy.cycle.turnOn}
        </Link>
      </p>
    );
  }
  if (!cycle) return null;
  const { done, total, unlinked } = cycle.stats;
  return (
    <p data-testid="cycle-line" className="caption">
      {copy.cycle.line(cycle.number, day(cycle.startsOn), day(cycle.endsOn), done, total)}
      {unlinked > 0 && (
        <>
          {" · "}
          <Link href={unlinkedHref} className="underline">
            {copy.cycle.unlinked(unlinked)}
          </Link>
        </>
      )}
    </p>
  );
}
