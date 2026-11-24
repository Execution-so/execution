import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CardFrame } from "./card-frame";

/**
 * UpcomingCard - "Coming up this week" populated state. Lists upcoming
 * milestones, check-ins, meetings, and reviews with a type stamp and
 * human-formatted timing.
 *
 * Ported from `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentum.jsx`
 * lines 734-792. Data-driven; the original hardcoded fixture data.
 *
 * Re-themed on the editorial kit (DESIGN.md 0.5): the frame is `.card` (or
 * nothing when `frame="none"`, the Momentum case), the header is a
 * `.rulehead` with a real h2 and the item count as a mono `.caption`, each
 * item is a `.row` (a real `<a>` when it has an href), the type is a toned
 * `.stamp`, when and team are a caption line. No inline style (DESIGN.md
 * 0.6); the Settings density pref no longer reaches this card.
 *
 * Empty state: a Pace-voice caption so the surface always has shape.
 */

export type UpcomingItemType = "milestone" | "check-in" | "meeting" | "review";

export interface UpcomingItem {
  id: string;
  title: string;
  type: UpcomingItemType;
  when: string;
  teamLabel?: string;
  href?: string; // when present, the row is a link to this URL
}

export interface UpcomingCardProps {
  items: UpcomingItem[];
  className?: string;
  frame?: CardFrame;
}

const TYPE_STAMP: Record<UpcomingItemType, { tone: string; label: string }> = {
  milestone: { tone: "stamp-steady", label: "MILESTONE" },
  "check-in": { tone: "stamp-accent", label: "CHECK-IN" },
  meeting: { tone: "stamp-caution", label: "MEETING" },
  review: { tone: "stamp-drift", label: "REVIEW" },
};

const EMPTY_COPY = "Milestones, check-ins and reviews due this week show up here.";

export function UpcomingCard({ items, className, frame = "card" }: UpcomingCardProps) {
  return (
    <section
      data-testid="upcoming-card"
      className={cn(frame === "card" && "card", "overflow-hidden", className)}
      aria-labelledby="upcoming-title"
    >
      <div className={cn("rulehead mb-3", frame === "card" && "mx-4 mt-4")}>
        <h2 id="upcoming-title">Coming up this week</h2>
        {items.length > 0 && (
          <span data-testid="upcoming-count" className="caption mono">
            {items.length} {items.length === 1 ? "ITEM" : "ITEMS"}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <p data-testid="upcoming-empty" className="caption px-4 py-6 text-center">
          {EMPTY_COPY}
        </p>
      ) : (
        items.map((it) => {
          const stamp = TYPE_STAMP[it.type];
          const body = (
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span data-testid="upcoming-type-chip" className={cn("stamp", stamp.tone)}>
                  {stamp.label}
                </span>
                <span className="text-(length:--step--1) font-medium text-(--ink-1)">
                  {it.title}
                </span>
              </div>
              <div className="caption flex items-center gap-2">
                <span data-testid="upcoming-when">{it.when}</span>
                {it.teamLabel && (
                  <>
                    <span className="dot bg-(--ink-4)" aria-hidden="true" />
                    <span>{it.teamLabel}</span>
                  </>
                )}
              </div>
            </div>
          );

          if (it.href) {
            return (
              <Link key={it.id} href={it.href} asChild>
                <a
                  href={it.href}
                  data-testid="upcoming-row"
                  data-type={it.type}
                  className="row text-inherit no-underline"
                >
                  {body}
                  <ChevronRight size={14} className="shrink-0 text-(--ink-3)" aria-hidden="true" />
                </a>
              </Link>
            );
          }
          return (
            <div key={it.id} data-testid="upcoming-row" data-type={it.type} className="row">
              {body}
            </div>
          );
        })
      )}
    </section>
  );
}
