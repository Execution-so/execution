import "dotenv/config";
import { describe, it, expect } from "vitest";
import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { workspaces } from "@shared/schema";
import { runMonthlyTokenReset, shiftOverflowToOverage } from "./token-tracker";
import { getTierConfig } from "./tier-config";

const ROLLBACK = new Error("rollback");

/**
 * Runs the job inside a transaction that always rolls back: the job updates
 * every matching workspace in the database, and other suites' rows must not
 * keep that change. A lock wait fails fast instead of hanging a parallel run.
 */
async function inRolledBackTx(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>) {
  await expect(
    db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
      await fn(tx);
      throw ROLLBACK;
    }),
  ).rejects.toBe(ROLLBACK);
}

describe("runMonthlyTokenReset", () => {
  it("starts a new month for a due workspace and gives a never-granted one Free's budget, never its tier's", async () => {
    // In the past, so the reset UPDATE matches only this test's rows.
    const now = new Date("2000-06-15T00:00:00Z");
    const [due, unset, handSet, notDue] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const slug = (name: string, id: string) => `${name}-${id.slice(-8)}`;

    await inRolledBackTx(async (tx) => {
      await tx.insert(workspaces).values([
        { id: due, name: "Due", slug: slug("due", due), subscriptionTier: "pro", plan: "pro", monthlyTokenBudget: 4_000_000, monthlyTokensUsed: 900, monthlyOverageTokens: 50, tokenBudgetResetAt: new Date("2000-06-14T00:00:00Z") },
        // What a failed initializeTrial left before migration 0017 (Slingshot on prod): tier pro_plus, budget 5,000.
        { id: unset, name: "Unset", slug: slug("unset", unset), subscriptionTier: "pro_plus", plan: "pro_plus", monthlyTokensUsed: 5_000, monthlyOverageTokens: 17_475 },
        // A budget set by hand with no reset date.
        { id: handSet, name: "Hand set", slug: slug("handset", handSet), subscriptionTier: "enterprise", plan: "enterprise", monthlyTokenBudget: 40_000_000, monthlyTokensUsed: 1_024_763 },
        { id: notDue, name: "Not due", slug: slug("notdue", notDue), subscriptionTier: "free", plan: "free", monthlyTokenBudget: 125_000, monthlyTokensUsed: 700, tokenBudgetResetAt: new Date("2000-07-01T00:00:00Z") },
      ] as any);

      const result = await runMonthlyTokenReset(now, tx);
      expect(result.reset).toBe(1);
      expect(result.freeBudget).toBeGreaterThanOrEqual(1);
      expect(result.keptBudget).toBeGreaterThanOrEqual(1);

      const read = async (id: string) => (await tx.select().from(workspaces).where(eq(workspaces.id, id)))[0];
      const nextReset = new Date("2000-07-15T00:00:00Z").getTime();

      const d = await read(due);
      expect([d.monthlyTokensUsed, d.monthlyOverageTokens, d.monthlyTokenBudget]).toEqual([0, 0, 4_000_000]);
      expect(d.tokenBudgetResetAt?.getTime()).toBe(nextReset);

      const u = await read(unset);
      const free = getTierConfig("free");
      expect(u.subscriptionTier).toBe("pro_plus");
      expect([u.monthlyTokensUsed, u.monthlyOverageTokens]).toEqual([0, 0]);
      expect([u.monthlyTokenBudget, u.overageCapMultiplier]).toEqual([free.monthlyTokenBudget, free.overageCapMultiplier]);
      expect(u.tokenBudgetResetAt?.getTime()).toBe(nextReset);

      const h = await read(handSet);
      expect([h.monthlyTokenBudget, h.monthlyTokensUsed]).toEqual([40_000_000, 0]);
      expect(h.tokenBudgetResetAt?.getTime()).toBe(nextReset);

      const n = await read(notDue);
      expect([n.monthlyTokensUsed, n.tokenBudgetResetAt?.getTime()]).toEqual([700, new Date("2000-07-01T00:00:00Z").getTime()]);

      // A second run the same day changes nothing it already handled.
      expect((await runMonthlyTokenReset(now, tx)).reset).toBe(0);
      expect((await read(unset)).monthlyTokenBudget).toBe(free.monthlyTokenBudget);
      expect((await read(handSet)).monthlyTokenBudget).toBe(40_000_000);
    });
  }, 20_000);
});

describe("shiftOverflowToOverage", () => {
  // protects=a request past the budget never carries last month's overflow into a reset month, and two requests at
  // once do not both move the combined overflow; fails_when=the shift writes an absolute monthly_tokens_used again
  // or moves more than the row is still over its budget.
  it("moves only this request's share, and nothing once a reset brought the row under budget", async () => {
    const [racing, reset] = [randomUUID(), randomUUID()];
    await inRolledBackTx(async (tx) => {
      await tx.insert(workspaces).values([
        // Two requests of 300 and 500 both landed on a 1,000 budget that had 900 used: 1,700 now.
        { id: racing, name: "Racing", slug: `racing-${racing.slice(-8)}`, monthlyTokenBudget: 1_000, monthlyTokensUsed: 1_700, monthlyOverageTokens: 0 },
        // The monthly reset committed after this request's increment.
        { id: reset, name: "Reset", slug: `reset-${reset.slice(-8)}`, monthlyTokenBudget: 1_000, monthlyTokensUsed: 0, monthlyOverageTokens: 0 },
      ]);

      await shiftOverflowToOverage(racing, 500, tx); // the 500 request saw 1,700: its own 500 is over
      await shiftOverflowToOverage(racing, 200, tx); // the 300 request saw 1,200 first: 200 of it is over
      await shiftOverflowToOverage(reset, 400, tx);

      const read = async (id: string) => (await tx.select().from(workspaces).where(eq(workspaces.id, id)))[0];
      expect(await read(racing)).toMatchObject({ monthlyTokensUsed: 1_000, monthlyOverageTokens: 700 });
      expect(await read(reset)).toMatchObject({ monthlyTokensUsed: 0, monthlyOverageTokens: 0 });
    });
  });
});
