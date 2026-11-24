// Note: the db import path intentionally uses "../../server/db" instead of the
// shorter "../db" because vitest.config.ts aliases the literal string "../db"
// to a stub used by unit tests. The seed needs the REAL db connection (it runs
// at server boot and against a live Postgres instance in tests for this file).
// See server/lib/pace/dashboard-narrative/schema.test.ts for the same trick.
import { db } from "../../server/db";
import { users } from "../../shared/schema";

/**
 * Canonical id of the Pace system user singleton.
 *
 * Used as `user_id` / `userId` on Pace-authored rows across audit_logs,
 * agent_actions, and pace_narratives. Always import this constant rather
 * than typing the literal string — a typo like `"pace_system"` vs
 * `"pace-system"` will produce silent zero-result queries against joined
 * tables (no FK error, just empty results).
 */
export const PACE_SYSTEM_USER_ID = "pace-system";

/**
 * Idempotent seed for the `pace-system` user singleton.
 *
 * Why a singleton user row?
 *   Pace-authored audit logs, agent actions, and pace_narratives all set
 *   `user_id = 'pace-system'`. The UI's PaceAuthorTag (RecentDecisionsCard,
 *   StrategyCommitLogCard) joins on this id to render Pace as the author.
 *   Having a real row simplifies joins vs. branching every query on
 *   `user_id = 'pace-system'` separately.
 *
 * Safety:
 *   - Inserted with ON CONFLICT DO NOTHING, so safe to call on every boot.
 *   - `password_hash` is NULL (cannot log in via password).
 *   - `email` uses a non-routable subdomain so accidental sends bounce.
 *   - `status` = 'active' so it satisfies any "active user" filters in joins.
 *   - `email_verified` = true to keep it out of any "needs verification" UI.
 *   - `is_system_admin` = false; this is not a backdoor admin account.
 */
export async function seedPaceSystemUser(): Promise<void> {
  await db
    .insert(users)
    .values({
      id: PACE_SYSTEM_USER_ID,
      email: "pace@system.getvelocity.ai",
      fullName: "Pace",
      passwordHash: null,
      avatarUrl: null,
      status: "active",
      emailVerified: true,
      isSystemAdmin: false,
    })
    .onConflictDoNothing({ target: users.id });
}
