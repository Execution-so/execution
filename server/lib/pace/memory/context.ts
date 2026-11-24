// F1a (2026-09-13): the prompt block that makes memory push instead of pull.
// Pure formatting. The rows come from recallRecentMemories (newest first,
// scope-filtered, no embedding call) and recallKnowledgeAcrossIntegrations.
// The cap keeps the block near 300 tokens so the fabrication class the
// Phase 4 prompt diet removed cannot creep back in through memory.

export const MEMORY_CONTEXT_MAX_CHARS = 1200;

export interface MemoryLine {
  id: string;
  content: string;
  kind: string;
  scopeKind: string;
}

export interface KnowledgeLine {
  integrationType: string;
  knowledgeKey: string;
  knowledgeValue: string;
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

/** Renders memories then knowledge as bullet lines, stopping before the cap.
 * The [8-char id] lets Pace name a memory in note_memory.replaces (spec Part 2).
 * F2 (2026-10-14): with knowledgeTotals, one marker line per integration that
 * has more rows saved than rendered. Markers sit outside the cap so the cap can
 * never cut them (same idea as the KR map krMapOmissions, #208).
 */
export function renderMemoryContext(input: {
  memories: MemoryLine[];
  knowledge: KnowledgeLine[];
  knowledgeTotals?: Record<string, number>;
}): string {
  const lines = [
    ...input.memories.map((m) => ({ text: `- [${m.id.slice(0, 8)}] (${m.kind}, ${m.scopeKind}) ${oneLine(m.content)}`, integration: null })),
    ...input.knowledge.map((k) => ({ text: `- ${k.integrationType}: ${k.knowledgeKey}: ${oneLine(k.knowledgeValue)}`, integration: k.integrationType })),
  ];
  const out: string[] = [];
  const rendered: Record<string, number> = {};
  let size = 0;
  for (const line of lines) {
    const next = size + line.text.length + (out.length ? 1 : 0);
    if (next > MEMORY_CONTEXT_MAX_CHARS) break;
    out.push(line.text);
    if (line.integration) rendered[line.integration] = (rendered[line.integration] ?? 0) + 1;
    size = next;
  }
  for (const [integration, total] of Object.entries(input.knowledgeTotals ?? {})) {
    const hidden = total - (rendered[integration] ?? 0);
    if (hidden > 0) {
      out.push(`- (${hidden} more ${integration} items saved: call recall_integration_knowledge with integrationType "${integration}" for the full list)`);
    }
  }
  return out.join("\n");
}
