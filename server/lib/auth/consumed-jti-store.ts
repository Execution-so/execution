import { lt } from "drizzle-orm";
import { db } from "../../db";
import { consumedStreamJtis } from "@shared/schema";

/**
 * Record a stream-token jti as spent. Returns true for the first caller only,
 * across every replica (the PRIMARY KEY decides, not process memory; E13).
 *
 * ponytail: the sweep of expired rows runs on each successful consume, one
 * small DELETE per SSE open. Move it to a scheduled job if SSE opens ever
 * reach many per second.
 */
export async function consumeJtiOnce(jti: string, expiresAt: Date): Promise<boolean> {
  const inserted = await db
    .insert(consumedStreamJtis)
    .values({ jti, expiresAt })
    .onConflictDoNothing()
    .returning({ jti: consumedStreamJtis.jti });
  if (inserted.length === 0) return false;
  try {
    await db.delete(consumedStreamJtis).where(lt(consumedStreamJtis.expiresAt, new Date()));
  } catch (err) {
    // A failed sweep leaves a few extra rows; the token itself is already safe.
    console.warn("[stream-token] expired jti sweep failed:", err instanceof Error ? err.message : err);
  }
  return true;
}
