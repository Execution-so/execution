// server/lib/onboarding/connect-reading-flag.ts
/** True when the onboarding Connect + Reading bundle (Part 3) is enabled. Default OFF. */
export function isConnectReadingEnabled(): boolean {
  return process.env.ONBOARDING_CONNECT_READING_ENABLED === "true";
}
