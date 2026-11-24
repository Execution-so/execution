// Central AI model configuration — single source of truth
// Override via env vars: CLAUDE_HAIKU_MODEL, CLAUDE_SONNET_MODEL

export const AI_MODELS = {
  haiku: process.env.CLAUDE_HAIKU_MODEL || "claude-haiku-4-5",
  sonnet: process.env.CLAUDE_SONNET_MODEL || "claude-sonnet-4-6",
} as const;
