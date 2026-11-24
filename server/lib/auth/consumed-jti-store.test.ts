import "dotenv/config";
import { randomUUID } from "crypto";
import { describe, it, expect, afterAll } from "vitest";
import { inArray } from "drizzle-orm";
import { db } from "../../db";
import { consumedStreamJtis } from "@shared/schema";
import { consumeJtiOnce } from "./consumed-jti-store";

// Real DB on purpose: the whole point (E13) is that the single-use guarantee
// lives in Postgres, so a second replica sees the first one's consumption.
const used: string[] = [];
const soon = () => new Date(Date.now() + 60_000);

afterAll(async () => {
  if (used.length) await db.delete(consumedStreamJtis).where(inArray(consumedStreamJtis.jti, used));
});

describe("consumeJtiOnce (E13)", () => {
  it("the first use wins, the second is refused", async () => {
    const jti = randomUUID();
    used.push(jti);
    expect(await consumeJtiOnce(jti, soon())).toBe(true);
    expect(await consumeJtiOnce(jti, soon())).toBe(false);
  });

  it("two replicas racing on one jti: exactly one wins", async () => {
    const jti = randomUUID();
    used.push(jti);
    const results = await Promise.all([consumeJtiOnce(jti, soon()), consumeJtiOnce(jti, soon())]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("a successful consume sweeps rows past their expiry", async () => {
    const stale = randomUUID();
    const fresh = randomUUID();
    used.push(stale, fresh);
    await db.insert(consumedStreamJtis).values({ jti: stale, expiresAt: new Date(Date.now() - 1_000) });
    expect(await consumeJtiOnce(fresh, soon())).toBe(true);
    const left = await db
      .select({ jti: consumedStreamJtis.jti })
      .from(consumedStreamJtis)
      .where(inArray(consumedStreamJtis.jti, [stale, fresh]));
    expect(left.map((r) => r.jti)).toEqual([fresh]);
  });
});
