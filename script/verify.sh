#!/usr/bin/env bash
# Runs on this Mac every check the GitHub CI job used to run (decision 0006).
#   npm run verify          full run, before a merge (about the CI job's 15 to 20 minutes, less on a fast Mac)
#   npm run verify -- --quick   type check and free edition check only (the pre-push hook)
# The tests get a throwaway pgvector database in Docker (OrbStack), never the
# Neon dev database: DATABASE_URL is set here, and .env is not read at all, as
# on CI, so no test reaches a real outside service.
set -euo pipefail
cd "$(dirname "$0")/.."

QUICK=0
[ "${1:-}" = "--quick" ] && QUICK=1

step() { printf '\n\033[1m== %s\033[0m\n' "$1"; }

step "Reject NUL bytes in tracked text files"
git ls-files -z -- '*.ts' '*.tsx' '*.js' '*.jsx' '*.json' '*.md' '*.yml' '*.yaml' '*.css' '*.html' '*.sql' '*.sh' \
  | xargs -0 perl -e 'my $bad=0; for (@ARGV){ open my $f,"<",$_ or next; local $/; my $c=<$f>; if (index($c,"\0")>=0){ print "NUL bytes in: $_\n"; $bad=1 } } exit $bad'

step "TypeScript check"
npm run check

step "Free edition builds and compiles"
edition/check.sh

if [ "$QUICK" = 1 ]; then
  printf '\nquick checks passed\n'
  exit 0
fi

# ---- the database --------------------------------------------------------
# Own container and port, so it never touches the Mac Mini's ev-testdb (5433).
CONTAINER=ev-verifydb
PORT=5434
if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running; starting OrbStack"
  open -a OrbStack
  for _ in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || { echo "Docker did not start. Open OrbStack and run again."; exit 1; }
fi
if ! docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD=postgres -p "$PORT:5432" pgvector/pgvector:pg16 >/dev/null
fi
pg() { docker exec -i "$CONTAINER" psql -U postgres -At -v ON_ERROR_STOP=1 "$@"; }
for _ in $(seq 30); do pg -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
# A fresh database every run, as on CI.
pg -c "drop database if exists getvelocity_test with (force)" -c "drop database if exists selfhost_check with (force)" >/dev/null
pg -c "create database getvelocity_test" >/dev/null

export DATABASE_URL="postgresql://postgres:postgres@localhost:$PORT/getvelocity_test"
export DOTENV_CONFIG_PATH=/dev/null

step "Self-host migrations match the schema"
before="$(git status --porcelain migrations)"
# generate asks a question when a rename is ambiguous, and nobody is here to
# answer: cap it at 120 s where a timeout tool exists (macOS has none built in).
t="$(command -v timeout || command -v gtimeout || true)"
${t:+$t 120} npx drizzle-kit generate --name ci_drift < /dev/null
if [ "$(git status --porcelain migrations)" != "$before" ]; then
  git status --short migrations
  # Take back what generate just wrote, so the checkout is as it was.
  git ls-files --others --exclude-standard migrations | grep ci_drift | xargs rm -f
  [ -z "$before" ] && git checkout -- migrations
  echo "shared/schema.ts changed without a migration. Run: npm run db:generate, and commit the new file in migrations/."
  exit 1
fi
node -e '
  const e = require("./migrations/meta/_journal.json").entries;
  for (let i = 1; i < e.length; i++) if (e[i].when <= e[i - 1].when) {
    console.error(`${e[i].tag} is dated before ${e[i - 1].tag}: installs that ran ${e[i - 1].tag} would skip it. Delete it and run npm run db:generate again.`);
    process.exit(1);
  }'

step "Push schema to test database"
# `|| true`: yes dies of a broken pipe when push exits, and pipefail would count that.
{ yes || true; } | npx drizzle-kit push

step "Provision test database (boot SQL and seeds)"
npx tsx server/scripts/provision-test-db.ts

step "Self-host database builds from the migrations"
pg -c "create database selfhost_check" >/dev/null
SELF_HOSTED=true DATABASE_URL="${DATABASE_URL%/*}/selfhost_check" npx tsx server/scripts/provision-test-db.ts
tmp="$(mktemp -d)"
pg -d getvelocity_test < server/scripts/schema-fingerprint.sql > "$tmp/push.txt"
pg -d selfhost_check < server/scripts/schema-fingerprint.sql > "$tmp/migrations.txt"
diff "$tmp/push.txt" "$tmp/migrations.txt"

step "Server tests"
# 4 workers, as on the CI runner: with one per core (8 on the Air) bcrypt and
# the shared database get slow enough that some real-DB tests time out.
# --retry=1: a failed test runs once more. The known timing flakes (CLAUDE.md,
# SDD rule 6) pass on the second try; a real failure fails twice.
npm test -- --maxWorkers=4 --retry=1

step "Client tests"
# Same reasons as the server tests: debounced searches and 5 s timeouts slip
# when every core runs a jsdom worker.
npm run test:client -- --maxWorkers=4 --retry=1

step "Build"
npm run build

step "End to end tests"
# The built server, as on CI, but on its own port so a dev server on 3000 can
# stay up. Throwaway values only, as on CI.
npx playwright install --only-shell chromium >/dev/null
E2E_PORT=3199
# The server and Playwright both read SIGNUP_INVITATION_CODE.
export SIGNUP_INVITATION_CODE=LOCAL-ONLY
PORT=$E2E_PORT JWT_SECRET=local-only-jwt-secret-not-a-real-one \
  SESSION_SECRET=local-only-session-secret-not-a-real-one \
  ENCRYPTION_KEY=local-only-encryption-key-not-a-real-one \
  STREAM_TOKEN_SECRET=local-only-stream-token-secret-not-a-real-one \
  DISABLE_SCHEDULED_JOBS=true NODE_ENV=production \
  node dist/index.cjs > "$tmp/e2e-server.log" 2>&1 &
server_pid=$!
trap 'kill $server_pid 2>/dev/null || true' EXIT
for _ in $(seq 120); do curl -sf "http://localhost:$E2E_PORT/api/health" >/dev/null && break; sleep 1; done
curl -sf "http://localhost:$E2E_PORT/api/health" >/dev/null || { tail -20 "$tmp/e2e-server.log"; echo "the test server did not start"; exit 1; }
# CI=1 keeps CI's retries and single worker (playwright.config.ts); a set
# E2E_BASE_URL tells it not to start a second server.
CI=1 E2E_BASE_URL="http://localhost:$E2E_PORT" npm run test:e2e

printf '\nall checks passed\n'
