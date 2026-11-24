/**
 * Pure height math for the auto-growing onboarding composer.
 *
 * Extracted from the component so it is unit-testable: jsdom reports
 * `scrollHeight = 0`, so the grow/cap behavior cannot be asserted against a
 * live element. The branch logic lives here instead. (eng-review E1.)
 *
 * Below the cap the box hugs its content (overflow hidden); at or above the
 * cap it clamps and scrolls internally.
 */
export function computeTextareaHeight(
  scrollHeight: number,
  cap = 160,
): { height: number; overflowY: "hidden" | "auto" } {
  if (scrollHeight <= cap) {
    return { height: scrollHeight, overflowY: "hidden" };
  }
  return { height: cap, overflowY: "auto" };
}
