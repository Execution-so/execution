/**
 * Pure helpers for rendering an initiative's primary KR title in row/card
 * chrome (Task 9). Kept out of the components so they can be unit-tested
 * without React.
 */

const DEFAULT_MAX_CHARS = 40;
const ELLIPSIS = "…"; // … (single character)

/** Truncate a KR title to ~`maxChars` and append an ellipsis if cut. */
export function truncateKrTitle(title: string, maxChars: number = DEFAULT_MAX_CHARS): string {
  if (title.length <= maxChars) return title;
  // Trim then strip a trailing space so we don't render "Foo …".
  return title.slice(0, maxChars).trimEnd() + ELLIPSIS;
}

/**
 * Compose the display string for an initiative's primary KR with an overflow
 * affordance for additional links: e.g. `"Increase MAU... +2"` for 3 links.
 * Returns the raw title when only one (or zero) KR is linked.
 */
export function formatKrTitleWithOverflow(displayTitle: string, totalKrCount: number): string {
  if (totalKrCount <= 1) return displayTitle;
  return `${displayTitle} +${totalKrCount - 1}`;
}
