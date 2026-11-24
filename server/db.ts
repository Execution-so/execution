import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

const { Pool } = pg;

// Create PostgreSQL connection pool.
// `max` was 5, which the Pace narrative routes could exhaust under a burst:
// concurrent computes used to pin a connection across a multi-second Anthropic
// call, starving every other DB user (auth middleware, cron) into
// "timeout exceeded when trying to connect" (CONFIRMED prod 2026-05-25). The
// narrative routes no longer hold a connection across the model call, but we
// also raise the ceiling for headroom. Tunable via DB_POOL_MAX without a code
// change. Keep this comfortably under the Postgres server's max_connections
// (the pool is shared with connect-pg-simple's session store).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_MAX) || 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// Test connection on startup
pool.on("connect", () => {
  console.log("Connected to PostgreSQL database");
});

pool.on("error", (err) => {
  console.error("Unexpected error on idle client", err);
});

// Create Drizzle instance with schema
export const db = drizzle(pool, { schema });

// Export pool for session store
export { pool };

// Helper to check database connection
export async function checkDatabaseConnection(): Promise<boolean> {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    return true;
  } catch (error) {
    console.error("Database connection failed:", error);
    return false;
  }
}
