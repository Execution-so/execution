// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
// Use the same non-aliased path as the seed module itself. The "../db" form is
// stubbed by vitest.config.ts; "../../server/db" resolves to the real module.
import { db } from "../../server/db";
import { users } from "../../shared/schema";
import {
  seedPaceSystemUser,
  PACE_SYSTEM_USER_ID,
} from "./seed-pace-system-user";

describe("seedPaceSystemUser", () => {
  beforeEach(async () => {
    await db.delete(users).where(eq(users.id, PACE_SYSTEM_USER_ID));
  });

  it("inserts the pace-system user when missing", async () => {
    await seedPaceSystemUser();
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, PACE_SYSTEM_USER_ID));
    expect(row).toBeDefined();
    expect(row.fullName).toBe("Pace");
    expect(row.email).toBe("pace@system.getvelocity.ai");
    expect(row.passwordHash).toBeNull();
    expect(row.avatarUrl).toBeNull();
    expect(row.status).toBe("active");
    expect(row.emailVerified).toBe(true);
    expect(row.isSystemAdmin).toBe(false);
  });

  it("is idempotent — running twice does not throw or create duplicates", async () => {
    await seedPaceSystemUser();
    await seedPaceSystemUser();
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, PACE_SYSTEM_USER_ID));
    expect(rows.length).toBe(1);
  });
});
