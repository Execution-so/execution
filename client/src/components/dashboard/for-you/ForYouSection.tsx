import { ReactNode } from "react";
import { Link } from "wouter";

interface Props {
  title: string;
  count: number;
  shownCount: number;
  seeAllHref?: string;
  children: ReactNode;
}

export function ForYouSection({
  title,
  count,
  shownCount,
  seeAllHref,
  children,
}: Props) {
  // Empty sections are hidden entirely - the rail's global "You're all caught
  // up ✓" state covers the all-empty case, and skipping empty sections keeps
  // focus on what actually needs attention.
  if (count === 0) return null;

  const hasOverflow = count > shownCount;

  return (
    <section className="mb-5">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground tabular-nums">
            {count}
          </span>
        </div>
        {hasOverflow && seeAllHref && (
          <Link
            href={seeAllHref}
            className="text-[11px] text-muted-foreground hover:text-foreground"
          >
            See all ({count})
          </Link>
        )}
      </div>
      <div className="space-y-1.5">{children}</div>
    </section>
  );
}
