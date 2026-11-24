import { Link } from "wouter";
import { cn } from "@/lib/utils";

/**
 * Roadmap header (spec 6.8, rebrand phase 3 - Task 16).
 *
 * The breadcrumb lives in `Roadmap.tsx`'s `<TopbarSlot>` now, not here.
 * This component owns: the eyebrow range label, the data-backed `<h1>`
 * sentence, the Week/Month/Quarter/Year range toggle (a `role="group"`
 * of plain `aria-pressed` buttons on the `.seg` kit class - replacing the
 * old `role="tablist"`, which never implemented the tablist keyboard
 * pattern it promised), and the header-level actions (Filters slot, Share,
 * Add initiative).
 */

export type RoadmapView = "week" | "month" | "quarter" | "year";

const VIEW_ORDER: RoadmapView[] = ["week", "month", "quarter", "year"];
const VIEW_LABELS: Record<RoadmapView, string> = {
  week: "Week",
  month: "Month",
  quarter: "Quarter",
  year: "Year",
};

export type RoadmapHeaderProps = {
  /** Compact range label shown above the headline, e.g. "Q3 - Q4 2026". */
  eyebrow: string;
  /** The data-backed headline sentence (G12): "<N> initiatives across <range>." */
  title: string;
  view: RoadmapView;
  onViewChange: (view: RoadmapView) => void;
  /** Renders a Filters slot (popover trigger). */
  filtersSlot?: React.ReactNode;
  /** Optional click handler for the Share button. */
  onShare?: () => void;
};

export function RoadmapHeader({
  eyebrow,
  title,
  view,
  onViewChange,
  filtersSlot,
  onShare,
}: RoadmapHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 flex-wrap" style={{ marginBottom: 18 }}>
      <div style={{ minWidth: 0, flex: "1 1 280px" }}>
        <p className="eyebrow" style={{ margin: "0 0 6px" }}>{eyebrow}</p>

        <div
          data-coachmark-anchor="roadmap-header"
          className="flex items-center gap-3.5 flex-wrap"
        >
          <h1 data-testid="roadmap-title" style={{ margin: 0 }}>{title}</h1>

          {/* Week/Month/Quarter/Year range toggle */}
          <div className="seg" role="group" aria-label="Range" data-testid="roadmap-view-toggle">
            {VIEW_ORDER.map((v) => {
              const isActive = view === v;
              return (
                <button
                  key={v}
                  type="button"
                  className={cn(isActive && "sel")}
                  aria-pressed={isActive}
                  data-testid={`roadmap-view-${v}`}
                  onClick={() => onViewChange(v)}
                >
                  {VIEW_LABELS[v]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap" style={{ flexShrink: 0 }}>
        {filtersSlot}
        <button
          type="button"
          data-testid="roadmap-share-button"
          onClick={onShare}
          className="btn btn-line btn-sm"
        >
          Share
        </button>
        <Link href="/initiatives" asChild>
          <a href="/initiatives" className="btn btn-line btn-sm" data-testid="roadmap-add-initiative">
            Add initiative
          </a>
        </Link>
      </div>
    </div>
  );
}
