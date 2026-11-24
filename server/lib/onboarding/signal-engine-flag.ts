// server/lib/onboarding/signal-engine-flag.ts
/** True when the cold-start signal engine (Step-3 signal cards) is enabled. Default OFF.
 *  Only meaningful when ONBOARDING_CONNECT_READING_ENABLED is also on. */
export function isSignalEngineEnabled(): boolean {
  return process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED === "true";
}

/** True when the agentic metric resolver (long-tail metric reads via the
 *  LLM+Composio resolver) is enabled. Default OFF — when off, the signal engine
 *  behaves byte-identically to its deterministic-only path. */
export function isAgenticMetricReadEnabled(): boolean {
  return process.env.PACE_AGENTIC_METRIC_READ_ENABLED === "true";
}
