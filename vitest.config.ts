import { defineConfig } from "vitest/config";
import path from "path";

// NOTE: there is intentionally NO test-skip gate here anymore. CI's
// `build-and-test` provisions the test DB to app-runtime shape
// (.github/workflows/ci.yml runs `drizzle-kit push` then
// `server/scripts/provision-test-db.ts`, on the `pgvector/pgvector:pg16` image),
// so the real-DB integration suites run and gate in CI exactly like locally.
// The old CI_SKIP_REALDB skip list was removed once provisioning landed
// (2026-06-04) — see backlog.md → "CI green-gate".

export default defineConfig({
  test: {
    // Run tests from the repo root, not the client subfolder
    root: ".",
    environment: "node",
    // Server-only: client tests run via `npm run test:client`
    // (client/vitest.config.ts in jsdom env), e2e via Playwright.
    include: ["server/**/*.{test,spec,eval}.{ts,tsx}", "shared/**/*.{test,spec}.ts"],
    // Provides JWT_SECRET (and any future boot-guard env) before the module
    // graph loads — see vitest.setup.ts. Fixes the recurring "JWT_SECRET
    // environment variable is required" collection crash in CI / clean shells.
    setupFiles: ["./vitest.setup.ts"],
    // Once per run: after every file, delete the workspaces and users the
    // real-DB suites left on the Neon dev DB (never in CI). See the file.
    globalSetup: ["./vitest.global-setup.ts"],
  },
  resolve: {
    alias: {
      // Path aliases matching the server's tsconfig paths
      "@shared": path.resolve(__dirname, "shared"),
      "@": path.resolve(__dirname, "client", "src"),
      // ──────────────────────────────────────────────────────────────────────
      // DB STUB ALIAS — READ BEFORE EDITING
      // ──────────────────────────────────────────────────────────────────────
      // WHY this alias exists:
      //   server/lib/dashboard/* (and friends) `import { db } from "../db"` or
      //   `import { db } from "./db"`. For unit tests of pure logic on top of
      //   those modules, spinning up a real Postgres connection is expensive
      //   and brittle. The alias below redirects those literal import paths to
      //   server/lib/dashboard/__mocks__/db-stub.ts so the module graph never
      //   touches pg. This is fine — and intended — for tests that only care
      //   about logic, not real DB behavior.
      //
      // WHEN this alias is HARMFUL:
      //   Any test that wants to assert REAL Postgres behavior — schema
      //   validation (column types, NOT NULL), foreign-key constraints,
      //   partial unique indexes, `onConflictDoNothing` semantics, CASCADE
      //   deletes, real `db.execute(sql\`...\`)` against information_schema,
      //   etc. — MUST NOT be silently redirected to the stub. If it is, every
      //   assertion runs against an in-memory mock and can pass meaninglessly.
      //
      // HOW to bypass it (the trick: don't match the alias string):
      //   The alias keys match the LITERAL import string. So a test that needs
      //   the real db must use a path that does not literally start with
      //   "../db" or "./db". Use a fully-anchored relative path that includes
      //   "server/db" with extra leading segments, e.g.
      //     import { db } from "../../server/db"; // from server/scripts/*
      //     import { db } from "../../../db";     // from server/lib/pace/dashboard-narrative/*
      //   These resolve to the same server/db.ts file on disk but their
      //   import strings don't match any alias key here, so they go through
      //   to the real module.
      //
      // EXAMPLES of the bypass pattern in this repo:
      //   - server/scripts/seed-pace-system-user.ts (and .test.ts)
      //       both import from "../../server/db"
      //   - server/lib/pace/dashboard-narrative/schema.test.ts
      //       imports from "../../../db"
      //
      // If you find yourself "fixing" one of those workarounds to use the
      // shorter "../db" / "./db" path, stop — you're about to break those
      // tests silently. Update this comment instead, or rework the alias to
      // be more selective.
      // ──────────────────────────────────────────────────────────────────────
      // Redirect the real DB module to a lightweight stub so unit tests
      // don't need a live PostgreSQL connection.
      // The quarter-health.ts file does `import { db } from "../db"` which
      // resolves to server/lib/../db = server/db — map that to our stub.
      "server/lib/../db": path.resolve(
        __dirname,
        "server/lib/dashboard/__mocks__/db-stub.ts"
      ),
      "../db": path.resolve(
        __dirname,
        "server/lib/dashboard/__mocks__/db-stub.ts"
      ),
      // server/storage.ts imports "./db" (one level up from lib/ files that use "../db")
      // Both resolve to server/db.ts — alias both so unit tests don't need a live DB.
      "./db": path.resolve(
        __dirname,
        "server/lib/dashboard/__mocks__/db-stub.ts"
      ),
    },
  },
});
