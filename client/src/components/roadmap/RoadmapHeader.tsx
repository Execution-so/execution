import { useEffect, useId, useRef, useState } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { ROADMAP_NAME_MAX } from "@shared/roadmaps";

/**
 * Roadmap header (spec 6.8, rebrand phase 3 - Task 16; saved roadmaps D1, D9).
 *
 * The breadcrumb lives in `Roadmap.tsx`'s `<TopbarSlot>` now, not here.
 * This component owns: the eyebrow range label, the roadmap's name (small,
 * click to rename for editors), the data-backed `<h1>` sentence, the
 * Week/Month/Quarter/Year range toggle (a `role="group"` of plain
 * `aria-pressed` buttons on the `.seg` kit class), and the header-level
 * actions (Configure slot, Copy link, Add initiative).
 */

export type RoadmapView = "week" | "month" | "quarter" | "year";

const VIEW_ORDER: RoadmapView[] = ["week", "month", "quarter", "year"];
const VIEW_LABELS: Record<RoadmapView, string> = {
  week: "Week",
  month: "Month",
  quarter: "Quarter",
  year: "Year",
};

// D1: Inter 500 at --step-1, small above the h1.
const NAME_STYLE = { fontFamily: "var(--sans)", fontWeight: 500, fontSize: "var(--step-1)", lineHeight: 1.3 } as const;

export type RoadmapHeaderProps = {
  /** Above the headline: the range, e.g. "Q3 - Q4 2026", or a board's view name. */
  eyebrow: string;
  /** The data-backed headline sentence (G12): "<N> initiatives across <range>." */
  title: string;
  /** No view (a board): no Week, Month, Quarter, Year toggle. */
  view?: RoadmapView;
  onViewChange?: (view: RoadmapView) => void;
  /** The saved roadmap's name. */
  name: string;
  canRename: boolean;
  onRename: (name: string) => void;
  /** Opens the name for editing with focus (`?rename=1` from the list). */
  autoFocusName?: boolean;
  /** The Configure button (Task 7). */
  configureSlot?: React.ReactNode;
  onCopyLink: () => void;
  /** The Share button and its dialog (saved roadmaps only). */
  shareSlot?: React.ReactNode;
};

function RoadmapName({
  name,
  canRename,
  onRename,
  autoFocus,
}: {
  name: string;
  canRename: boolean;
  onRename: (name: string) => void;
  autoFocus: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const cancelled = useRef(false);
  const inputId = useId();

  const start = () => {
    cancelled.current = false;
    setError(false);
    setDraft(name);
  };
  useEffect(() => {
    if (autoFocus && canRename) start();
    // Only when the request to rename arrives, not on every name change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, canRename]);

  function commit() {
    if (cancelled.current || draft === null) return;
    const next = draft.trim();
    if (!next) return setError(true);
    setDraft(null);
    if (next !== name) onRename(next);
  }

  if (draft === null) {
    // Nothing to show or rename until the roadmap has loaded.
    if (!name) return null;
    return canRename ? (
      <button
        type="button"
        data-testid="roadmap-name"
        className="block text-left text-(--ink-1) hover:underline"
        style={NAME_STYLE}
        onClick={start}
      >
        {name}
      </button>
    ) : (
      <p data-testid="roadmap-name" className="text-(--ink-1)" style={NAME_STYLE}>
        {name}
      </p>
    );
  }

  return (
    <div className="field" style={{ maxWidth: 420 }}>
      <label className="label" htmlFor={inputId}>
        {roadmapCopy.picker.nameLabel}
      </label>
      <input
        id={inputId}
        autoFocus
        className="input"
        style={NAME_STYLE}
        maxLength={ROADMAP_NAME_MAX}
        value={draft}
        aria-invalid={error || undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            cancelled.current = true;
            setDraft(null);
          }
        }}
        onBlur={commit}
      />
      {error && (
        <p id={`${inputId}-error`} role="alert" className="caption">
          {roadmapCopy.page.nameRequired}
        </p>
      )}
    </div>
  );
}

export function RoadmapHeader({
  eyebrow,
  title,
  view,
  onViewChange,
  name,
  canRename,
  onRename,
  autoFocusName = false,
  configureSlot,
  onCopyLink,
  shareSlot,
}: RoadmapHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 flex-wrap" style={{ marginBottom: 12 }}>
      <div style={{ minWidth: 0, flex: "1 1 280px" }}>
        <p className="eyebrow" style={{ margin: "0 0 6px" }}>{eyebrow}</p>
        <div style={{ marginBottom: 6 }}>
          <RoadmapName name={name} canRename={canRename} onRename={onRename} autoFocus={autoFocusName} />
        </div>

        <div
          data-coachmark-anchor="roadmap-header"
          className="flex items-center gap-3.5 flex-wrap"
        >
          {/* tabIndex -1: the side panel returns focus here when its opener is gone (DS15). */}
          <h1 data-testid="roadmap-title" tabIndex={-1} style={{ margin: 0 }}>{title}</h1>

          {/* Week/Month/Quarter/Year range toggle */}
          {view && (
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
                    onClick={() => onViewChange?.(v)}
                  >
                    {VIEW_LABELS[v]}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap" style={{ flexShrink: 0 }}>
        {configureSlot}
        <button
          type="button"
          data-testid="roadmap-copy-link"
          onClick={onCopyLink}
          className="btn btn-line btn-sm"
        >
          {roadmapCopy.page.copyLink}
        </button>
        {shareSlot}
        <Link href="/initiatives" asChild>
          <a href="/initiatives" className="btn btn-line btn-sm" data-testid="roadmap-add-initiative">
            Add initiative
          </a>
        </Link>
      </div>
    </div>
  );
}
