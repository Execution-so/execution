import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../db";
import { workspaces } from "@shared/schema";
import { inArray } from "drizzle-orm";
import { isWorkspaceLocked, lockedWorkspaceSql } from "./trial-manager";

// protects=the SQL form of the lock agrees with the TS rule on a real row for every Stripe status (D10);
// fails_when=lockedWorkspaceSql drifts from isWorkspaceLocked, so a raw query (memory backfill) treats a
// cancelled workspace as open or an active one as locked.
const STATUSES = [null, "active", "trialing", "past_due", "incomplete", "incomplete_expired", "canceled", "unpaid", "paused"] as const;
const ids: string[] = [];

afterAll(async () => {
  if (ids.length) await db.delete(workspaces).where(inArray(workspaces.id, ids));
});

describe("lockedWorkspaceSql agrees with isWorkspaceLocked", () => {
  it.each(STATUSES)("converted paid workspace, subscription status %s", async (status) => {
    const id = randomUUID();
    ids.push(id);
    await db.insert(workspaces).values({
      id, name: "Lock SQL", slug: `lock-sql-${id.slice(-8)}`,
      subscriptionTier: "pro", plan: "pro", trialConverted: true,
      trialEndsAt: new Date(Date.now() - 86_400_000), stripeSubscriptionStatus: status,
    } as any);
    const { rows } = await pool.query(
      `SELECT w.subscription_tier AS "subscriptionTier", w.trial_ends_at AS "trialEndsAt", w.trial_converted AS "trialConverted",
              w.stripe_subscription_status AS "stripeSubscriptionStatus", ${lockedWorkspaceSql("w")} AS locked
         FROM workspaces w WHERE w.id = $1`,
      [id],
    );
    const { locked, ...row } = rows[0];
    expect(locked).toBe(isWorkspaceLocked(row));
    expect(locked).toBe(status === "canceled" || status === "unpaid" || status === "paused");
  });
});
