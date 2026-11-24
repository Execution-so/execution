import { tokens } from "@/lib/design-tokens";
import { SkeletonGanttBar } from "@/components/ui/skeleton-screens";

/**
 * v2 Roadmap loading state (B2 §8). Spinners are forbidden in v2 surfaces
 * We mirror the eventual layout with a stack of
 * `<SkeletonGanttBar>` rows so the timeline has a stable visual anchor
 * while data lands.
 */
export function RoadmapLoading({ rows = 6 }: { rows?: number }) {
  return (
    <div
      data-testid="roadmap-loading"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 12,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      {Array.from({ length: rows }).map((_, i) => (
        <SkeletonGanttBar key={i} />
      ))}
    </div>
  );
}
