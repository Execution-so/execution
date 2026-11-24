export type CardFrame = "card" | "none";

/**
 * Populated dashboard cards render the kit `.card` frame by default
 * ("card", every standalone caller). Momentum lays each card into a ruled
 * section instead (phase 3 rebrand, T11) and passes frame="none" to drop
 * just the frame; the card's rulehead, rows and empty state stay put.
 *
 * The `cardFrameStyle()` helper that once produced the inline frame is gone:
 * every card now wears `.card` as a class (PRs 266 to 277).
 */
