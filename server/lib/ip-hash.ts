import { createHash } from "crypto";

/**
 * SHA-256 hash of (ip + daily-rotating salt). Daily granularity strikes the
 * balance between abuse-pattern detection and long-term untraceability.
 * The salt is the UTC date (YYYY-MM-DD), so the hash naturally rotates at
 * midnight UTC.
 */
export function hashIp(ip: string | undefined | null, now: Date = new Date()): string | null {
  if (!ip) return null;
  const day = now.toISOString().slice(0, 10);
  return createHash("sha256").update(`${ip}::${day}`).digest("hex");
}
