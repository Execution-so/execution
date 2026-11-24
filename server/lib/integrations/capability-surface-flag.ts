// server/lib/integrations/capability-surface-flag.ts
/** True when the Pace capability surface (chips + connect-time reveal) is enabled. Default OFF. */
export function isCapabilitySurfaceEnabled(): boolean {
  return process.env.PACE_CAPABILITY_SURFACE_ENABLED === "true";
}
