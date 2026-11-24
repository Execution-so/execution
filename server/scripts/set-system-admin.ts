/**
 * CLI utility to set a user as system admin.
 * Usage: npx tsx server/scripts/set-system-admin.ts <email>
 */
import { db } from "../db";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error("Usage: npx tsx server/scripts/set-system-admin.ts <email>");
    process.exit(1);
  }

  const result = await db
    .update(users)
    .set({ isSystemAdmin: true, updatedAt: new Date() })
    .where(eq(users.email, email.toLowerCase()))
    .returning({ id: users.id, email: users.email, fullName: users.fullName });

  if (result.length === 0) {
    console.error(`No user found with email: ${email}`);
    process.exit(1);
  }

  console.log(`System admin set for: ${result[0].fullName} (${result[0].email})`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
