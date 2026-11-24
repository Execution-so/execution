// Ordered longest-first so that overlapping patterns (e.g. "large language model"
// vs "language model") are matched greedily by the alternation.
const BANNED_PATTERN = /\b(large language model|language model|ai assistant|claude|sonnet|anthropic)\b/gi;

// Maximum length of any single banned term: "large language model" = 20 chars.
// The tail we must inspect for a potential cross-delta split is at most this long.
const MAX_BANNED_TERM_LEN = 20;

// All banned terms (lower-cased), used to detect whether the buffer tail could
// be the START of a term that is still arriving in a future delta.
const BANNED_TERMS = [
  "large language model",
  "language model",
  "ai assistant",
  "claude",
  "sonnet",
  "anthropic",
];

export interface ThinkingTextFilter {
  /**
   * Process one streaming delta. Returns the redacted text that is safe to emit
   * immediately. May return "" if the tail might contain a partial banned term
   * that spans into the next delta.
   */
  process(delta: string): string;
  /**
   * Drains and redacts any text still buffered after the final delta has arrived.
   * Returns "" when there is nothing buffered (all text was already emitted by
   * process()). Always call once after the stream ends to release held text.
   */
  flush(): string;
}

/**
 * Returns true if `tail` ends with a prefix of any banned term preceded by a
 * word boundary — i.e., the tail might be the start of a banned word that
 * continues in the next streaming delta.
 */
function tailCouldSplitBannedTerm(tail: string): boolean {
  const lower = tail.toLowerCase();
  for (const term of BANNED_TERMS) {
    // Check all prefixes of the term (at least 1 char).
    for (let prefixLen = 1; prefixLen <= term.length; prefixLen++) {
      const prefix = term.slice(0, prefixLen);
      if (lower.endsWith(prefix)) {
        // Ensure a word boundary precedes this prefix position in the tail.
        const startIdx = lower.length - prefixLen;
        const charBefore = startIdx > 0 ? lower[startIdx - 1] : null;
        const isWordBoundary = charBefore === null || /\W/.test(charBefore);
        if (isWordBoundary) {
          return true;
        }
      }
    }
  }
  return false;
}

export function createThinkingTextFilter(): ThinkingTextFilter {
  let buffer = "";

  function redact(s: string): string {
    return s.replace(BANNED_PATTERN, "—");
  }

  return {
    process(delta) {
      if (!delta) return "";
      buffer += delta;

      // Inspect only the last MAX_BANNED_TERM_LEN chars of the buffer to decide
      // whether the tail could be a partial banned term crossing into the next delta.
      const inspectStart = Math.max(0, buffer.length - MAX_BANNED_TERM_LEN);
      const head = buffer.slice(0, inspectStart); // definitely beyond split risk
      const tail = buffer.slice(inspectStart);    // might contain a partial term

      if (!tailCouldSplitBannedTerm(tail)) {
        // Whole buffer is safe to emit after redaction.
        const out = redact(buffer);
        buffer = "";
        return out;
      } else {
        // Hold the tail — it might complete a banned term in the next delta.
        // Emit and redact only the head portion.
        if (!head) return "";
        buffer = tail;
        return redact(head);
      }
    },

    /**
     * Drains and redacts any text still buffered after the final delta has arrived.
     * Returns "" when there is nothing buffered (all text was already emitted by
     * process()). Always call once after the stream ends.
     */
    flush() {
      if (!buffer) return "";
      const tail = redact(buffer);
      buffer = "";
      return tail;
    },
  };
}
