import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Single-file home for v2 skeleton primitives (E8). Built on top of the
 * existing `<Skeleton>` (Tailwind `animate-pulse rounded-md bg-primary/10`)
 * so we don't fork its motion vocabulary.
 *
 * Spinners are forbidden in v2 surfaces. Loading
 * states use these skeletons instead, and the placeholder shape mirrors the
 * real layout 1:1 so users get a stable visual anchor while data lands.
 *
 * Add new variants to this file as they're needed (rule of three before
 * extracting; before that, compose <Skeleton> inline at call sites).
 */

export function SkeletonStatCard({ className }: { className?: string }) {
  return (
    <div
      data-testid="skeleton-stat-card"
      className={cn(
        "rounded-xl border border-border bg-muted p-4 flex flex-col gap-3",
        className,
      )}
    >
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-8 w-24" />
      <Skeleton className="h-3 w-32" />
    </div>
  );
}

export function SkeletonTableRow({
  className,
  columns = 5,
}: {
  className?: string;
  columns?: number;
}) {
  return (
    <div
      data-testid="skeleton-table-row"
      className={cn("grid items-center gap-4 px-4 py-3 border-b border-border", className)}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: columns }).map((_, i) => (
        <Skeleton key={i} className="h-3 w-full max-w-[120px]" />
      ))}
    </div>
  );
}

export function SkeletonGanttBar({ className }: { className?: string }) {
  return (
    <div
      data-testid="skeleton-gantt-bar"
      className={cn("flex items-center gap-3 py-3", className)}
    >
      <Skeleton className="h-3 w-32" />
      <div className="flex-1 relative h-6">
        <Skeleton className="absolute h-6 rounded-md" style={{ left: "10%", width: "45%" }} />
      </div>
    </div>
  );
}

export function SkeletonChart({ className }: { className?: string }) {
  return (
    <div
      data-testid="skeleton-chart"
      className={cn(
        "rounded-xl border border-border bg-muted p-4 flex flex-col gap-3",
        className,
      )}
    >
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-40 w-full rounded-md" />
      <div className="flex gap-2">
        <Skeleton className="h-2 w-12" />
        <Skeleton className="h-2 w-12" />
        <Skeleton className="h-2 w-12" />
      </div>
    </div>
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      data-testid="skeleton-card"
      className={cn(
        "rounded-xl border border-border bg-muted p-4 flex flex-col gap-3",
        className,
      )}
    >
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-5/6" />
      <Skeleton className="h-3 w-2/3" />
    </div>
  );
}

export function SkeletonAvatar({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <Skeleton
      data-testid="skeleton-avatar"
      className={cn("rounded-full", className)}
      style={{ width: size, height: size }}
    />
  );
}
