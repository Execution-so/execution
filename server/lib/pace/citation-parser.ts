export type ParsedCitation = { ref: number; row_id: string };
export type CitationParseResult = {
  cleanedText: string;
  parsedCitations: ParsedCitation[];
};

const FOOTER_REGEX = /<pace-citations>\s*([\s\S]*?)\s*<\/pace-citations>/g;

export function extractCitationsFromFinalText(finalText: string): CitationParseResult {
  const matches = Array.from(finalText.matchAll(FOOTER_REGEX));
  if (matches.length === 0) {
    return { cleanedText: finalText, parsedCitations: [] };
  }

  // Strip ALL footer blocks from cleanedText, regardless of parse success.
  const cleanedText = finalText
    .replace(FOOTER_REGEX, "")
    .replace(/\n\n\n+/g, "\n\n")
    .trimEnd();

  // Use the LAST block as the source of truth for citations.
  const lastBlock = matches[matches.length - 1][1];

  let parsedCitations: ParsedCitation[] = [];
  try {
    const raw = JSON.parse(lastBlock);
    if (Array.isArray(raw)) {
      parsedCitations = raw
        .filter(
          (entry: unknown): entry is { ref: number; row_id: string } =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as { ref?: unknown }).ref === "number" &&
            typeof (entry as { row_id?: unknown }).row_id === "string" &&
            (entry as { row_id: string }).row_id.length > 0,
        )
        .map((entry) => ({ ref: entry.ref, row_id: entry.row_id }));
    }
  } catch {
    // Malformed JSON: block already stripped; return empty citations.
  }

  return { cleanedText, parsedCitations };
}
