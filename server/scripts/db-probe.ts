// Reusable ad-hoc DB probe — replaces the write-a-one-off-script-per-question pattern.
//
//   Dev (default):  npx tsx server/scripts/db-probe.ts "select count(*) from plans"
//   Prod:           railway run --service Postgres npx tsx server/scripts/db-probe.ts --prod "select ..."
//
// Read-only by default: only SELECT / WITH / EXPLAIN / SHOW run without --write.
// TZ is forced to UTC so naive text in one-off SELECTs (casts, extracts) reads the same everywhere; columns themselves are timestamptz since L36 (2026-09-10).
process.env.TZ = "UTC";
import "dotenv/config";
import { Pool } from "pg";

const args = process.argv.slice(2);
const prod = args.includes("--prod");
const allowWrite = args.includes("--write");
const sql = args.filter((a) => !a.startsWith("--")).join(" ").trim();

if (!sql) {
  console.error('Usage: npx tsx server/scripts/db-probe.ts [--prod] [--write] "SQL"');
  process.exit(1);
}

// ponytail: prefix regex, not a SQL parser — a data-modifying CTE could slip past; --write is the honest path for writes.
const READ_ONLY = /^\s*(select|with|explain|show)\b/i;
if (!allowWrite && !READ_ONLY.test(sql)) {
  console.error("Refusing non-read statement without --write.");
  process.exit(1);
}

const url = prod ? process.env.DATABASE_PUBLIC_URL : process.env.DATABASE_URL;
if (!url) {
  console.error(
    prod
      ? "No DATABASE_PUBLIC_URL — run via: railway run --service Postgres npx tsx server/scripts/db-probe.ts --prod \"SQL\""
      : "No DATABASE_URL in .env",
  );
  process.exit(1);
}

const pool = new Pool({ connectionString: url });

(async () => {
  try {
    const res = await pool.query(sql);
    console.log(`target=${prod ? "PROD" : "dev"} rows=${res.rowCount}`);
    if (res.rows.length) console.table(res.rows.slice(0, 100));
    if (res.rows.length > 100) console.log(`(… ${res.rows.length - 100} more rows truncated)`);
  } catch (e: any) {
    console.error("query failed:", e.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
