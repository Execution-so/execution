/**
 * Per-turn rules for Pace chat, shared by the mint route and the stream route.
 *
 * This module is the slot a later Jev PR plugs into (backlog "JEV ideas", N3
 * model router and 1.3 room silence gate). The bodies here are the rules as
 * they stood on the legacy POST /chat route, moved unchanged (F4 PR B, D3).
 */
import type { ModelRole } from "../ai/provider";

// Keywords that trigger Claude Sonnet (complex tasks).
// Decision 2026-05-18: keep this list narrow. Empirical basis: a 7-day
// ai_request_logs window showed 0 conversational chat turns escalated to
// Sonnet via these keywords, while Haiku handled 20 SSE workflow turns and
// 12 legacy chat turns at production quality. Sohaib, 2026-09-23 (F4 PR B):
// the 0 reflects no active users, not low value, so the stream route now
// calls this rule. Reopening criteria for widening the list: a workflow turn
// where Haiku visibly misses AND adding the phrase would have caught it.
const SONNET_KEYWORDS = [
  "analyze why",
  "deep dive",
  "root cause",
  "generate okr",
  "generate strategy",
  "comprehensive analysis",
];

function wantsEngine(message: string): boolean {
  const lower = message.toLowerCase();
  const hasComplexKeyword = SONNET_KEYWORDS.some((keyword) => lower.includes(keyword));
  const isLongMessage = message.length > 200;
  return hasComplexKeyword || (isLongMessage && lower.includes("why"));
}

/**
 * Which model answers this chat turn. Graceful degradation: at 80% of the
 * budget or more, Sonnet-worthy turns stay on the interface model. Own-key
 * workspaces (meterMode "observe") are never degraded on our budget.
 */
export function pickChatModelRole(
  message: string,
  budget: { meterMode?: string; usagePercent: number },
): ModelRole {
  if (!wantsEngine(message)) return "interface";
  return budget.meterMode === "observe" || budget.usagePercent < 80 ? "engine" : "interface";
}

/** True when the model's final text asks Pace to stay silent in a room. */
export function isRoomSilence(finalText: string): boolean {
  return finalText === "[PACE_SKIP]" || finalText.trim().startsWith("[PACE_SKIP]");
}

/**
 * True when a newer message means this turn must not run.
 * Private chat: the question must be the newest row.
 * Room: only a newer USER row blocks; a newer assistant row (Pace answering an
 * earlier question) does not. A blocked room turn therefore always has a later
 * turn whose history holds its question (Codex 1, eng review 2026-09-23).
 * `newestFirst` is DESC, as getPulseMessages returns it.
 */
export function isTurnSuperseded(
  newestFirst: ReadonlyArray<{ id: string; role: string }>,
  lastMessageId: string,
  isRoom: boolean,
): boolean {
  const idx = newestFirst.findIndex((m) => m.id === lastMessageId);
  if (idx === -1) return true;
  if (!isRoom) return idx !== 0;
  return newestFirst.slice(0, idx).some((m) => m.role === "user");
}

/**
 * Rows a turn reads to find its question and build its history. Past this
 * many newer rows a question counts as superseded, which it is.
 */
export const TURN_READ_ROWS = 100;

/** A private turn sends the question and the rows before it, up to these bounds. */
export const PRIVATE_HISTORY_ROWS = 40;
/** About 15,000 tokens of history at four characters a token. */
export const PRIVATE_HISTORY_CHARS = 60_000;

/**
 * The model input for a private turn, oldest first. The newest rows are kept
 * first, until either bound is reached, so a long conversation costs the same
 * each turn and never outgrows the model's context. It always holds the
 * question (`newestFirst[0]`), whatever its size, and starts on a user row:
 * a history cut in the middle of an exchange would open on an answer, which
 * the model API refuses.
 */
export function privateTurnHistory<T extends { role: string; content: string }>(
  newestFirst: readonly T[],
  maxRows: number = PRIVATE_HISTORY_ROWS,
  maxChars: number = PRIVATE_HISTORY_CHARS,
): T[] {
  const kept: T[] = [];
  let chars = 0;
  for (const row of newestFirst) {
    const size = row.content?.length ?? 0;
    if (kept.length > 0 && (kept.length >= maxRows || chars + size > maxChars)) break;
    kept.push(row);
    chars += size;
  }
  kept.reverse();
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return kept;
}

/** Earlier messages a room turn sends along with the question (legacy bound). */
export const ROOM_HISTORY_EARLIER = 8;

/**
 * The model input for a room turn: the question plus up to `earlier` rows
 * before it, oldest first. Rows saved after the question are left out, so the
 * input always ends on the user's question (Codex 5, eng review 2026-09-23).
 */
export function roomTurnHistory<T extends { id: string }>(
  newestFirst: readonly T[],
  lastMessageId: string,
  earlier: number = ROOM_HISTORY_EARLIER,
): T[] {
  const idx = newestFirst.findIndex((m) => m.id === lastMessageId);
  if (idx === -1) return [];
  return newestFirst.slice(idx, idx + 1 + earlier).reverse();
}
