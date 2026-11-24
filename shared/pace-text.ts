/**
 * Text rules for anything Pace writes, shared by the server (before a reply
 * is saved) and the client (before a reply is rendered).
 *
 * Lives in shared/ because the chat bubble is the only choke point that sees
 * every assistant reply: the live SSE stream, the history reload, and both
 * chat routes all render through it. A server-side strip alone would miss the
 * text as it streams in.
 */

/**
 * Deterministic backstop for the kit's no-dash rule: a spoken dash becomes a
 * comma, a dash between digits (a range) becomes a hyphen.
 *
 * The prompt rule is advice the model ignores. Measured 2026-09-06 on live
 * Haiku with NO_DASH_RULE in the chat prompt: four replies, three em dashes
 * each. Only this pass actually removes them.
 */
export function stripDashes(text: string): string {
  return text.replace(/(\d)\s*[–—]\s*(?=\d)/g, "$1-").replace(/\s*[–—]\s*/g, ", ");
}
