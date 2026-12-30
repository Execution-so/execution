// Central AI model configuration — single source of truth
// Override via env vars: CLAUDE_HAIKU_MODEL, CLAUDE_SONNET_MODEL

const SONNET_56 = "claude-sonnet-5-6";

export function usesAdaptiveSonnet(model: string): boolean {
  return model === SONNET_56 || model.startsWith(SONNET_56 + "-");
}

export const AI_MODELS = {
  haiku: process.env.CLAUDE_HAIKU_MODEL || "claude-haiku-4-5",
  sonnet: process.env.CLAUDE_SONNET_MODEL || SONNET_56,
} as const;
