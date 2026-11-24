/** Models wrap JSON in ```json fences despite instructions (verified live on
 *  Haiku 2026-05-19; open models do it more). One implementation, four
 *  consumers: metric-resolver (T3), synthesis-verifier (T2), openai-compat (T7),
 *  focus-drift classifier (T7). */
export function stripFence(s: string): string {
  return s.trim().replace(/^```(?:json)?\s*\r?\n?/i, "").replace(/\r?\n?```\s*$/i, "").trim();
}
