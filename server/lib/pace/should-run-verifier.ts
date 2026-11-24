import { extractCitationEvidenceFromToolCalls } from "./citation-evidence-extractor";

type ToolCall = { name: string; input: unknown; output: { status: string; data: unknown } };

export function shouldRunVerifier(toolCallsExecuted: ToolCall[]): boolean {
  const evidence = extractCitationEvidenceFromToolCalls(toolCallsExecuted);
  const sources = new Set<string>();
  for (const entry of Array.from(evidence.values())) sources.add(entry.source);
  return sources.size >= 2;
}
