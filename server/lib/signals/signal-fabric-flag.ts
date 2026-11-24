/** True when the External Signals Fabric (Layer 1 ingestion + read surface) is enabled. Default OFF. */
export function isSignalFabricEnabled(): boolean {
  return process.env.PACE_SIGNAL_FABRIC_ENABLED === "true";
}
