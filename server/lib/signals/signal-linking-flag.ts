/** True when Signals Fabric Layer 2 (signal↔KR linking + value-feed) is enabled. Default OFF. */
export function isSignalLinkingEnabled(): boolean {
  return process.env.PACE_SIGNAL_LINKING_ENABLED === "true";
}
