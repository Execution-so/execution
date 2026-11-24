// Stub for unit tests, replaces the real db connection so pure-function tests
// don't require a live PostgreSQL connection.
//
// How a test lands here: vitest.config.ts aliases the literal import
// strings "../db" and "./db" (plus "server/lib/../db") to this file. Any
// module that imports the db that way (most of server/lib/dashboard/*)
// gets this inert stub instead of a live pg Pool, so `db.select(...)` etc.
// resolve to `undefined` unless the test itself mocks `db` (via
// `vi.mock("../../db", ...)` with its own queue/builder, see
// team-dashboard.test.ts, staleness-trigger.test.ts) to control return
// values. There is no "real" behavior here to assert against, this file
// only exists so importing the module graph doesn't crash.
//
// How a real-DB test bypasses this alias: the alias only matches the
// LITERAL import string, not the resolved file. A test that needs the real
// Postgres connection imports via a path that still resolves to server/db.ts
// but does not literally start with "../db" or "./db", e.g.
// "../../../db" from server/lib/pace/<feature>/storage.test.ts. See the long
// comment on the alias block in vitest.config.ts for the full rationale and
// more examples.
export const db = {} as any;
export const pool = {} as any;
export async function checkDatabaseConnection() { return false; }
