import { cn } from "@/lib/utils";

/**
 * Inline "✦ Pace" tag, rendered next to author names on any artifact Pace
 * wrote (auto-generated narratives, drift findings authored by Pace,
 * onboarding plans, etc.).
 *
 * Visually distinct from a normal user avatar/name pair so a reader can
 * spot AI-authored content at a glance without reading body copy.
 *
 * A kit `.stamp` in the accent tone (DESIGN.md 0.5), the same tone as the
 * Pace card, so it stays in lockstep with the rest of the Pace surface. No
 * inline style (DESIGN.md 0.6).
 */
export type PaceAuthorTagProps = {
  className?: string;
};

export function PaceAuthorTag({ className }: PaceAuthorTagProps) {
  return (
    <span
      className={cn("stamp stamp-accent", className)}
      data-testid="pace-author-tag"
      aria-label="Authored by Pace"
    >
      <span aria-hidden="true">✦</span>
      <span>Pace</span>
    </span>
  );
}
