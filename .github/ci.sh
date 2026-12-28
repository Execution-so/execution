#!/usr/bin/env bash
# The checks every pull request has to pass (.github/workflows/ci.yml runs this
# file). Run them yourself before you push:
#
#   .github/ci.sh test   Typecheck, both test suites and the build. Needs
#                        `npm ci` done and DATABASE_URL pointing at an EMPTY
#                        PostgreSQL 16 with pgvector. The tests write to that
#                        database and do not clean up, so use a throwaway one:
#                          docker run -d --name execution-test -p 5433:5432 \
#                            -e POSTGRES_PASSWORD=postgres pgvector/pgvector:pg16
#                          export DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres
#
#   .github/ci.sh boot   Builds the Docker image, starts it the way the README
#                        says, signs up, reads the new workspace back and checks
#                        that a second sign up is refused. Needs Docker and
#                        Node. It uses its own project name and port, so an
#                        install running on this machine is not touched.
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-}" in
  test)
    : "${DATABASE_URL:?set DATABASE_URL to a throwaway database (see the top of this file)}"
    npm run check
    # Builds the tables the way a self-hosted server does at its first start.
    SELF_HOSTED=true npx tsx server/scripts/provision-test-db.ts
    npm test
    npm run test:client
    npm run build
    ;;

  boot)
    compose="docker compose"
    $compose version >/dev/null 2>&1 || compose="docker-compose"
    export COMPOSE_PROJECT_NAME="execution-ci-$(node -p 'require("crypto").randomUUID()')" PORT="${CI_PORT:-3999}"
    export BIND=127.0.0.1 APP_URL="http://localhost:$PORT"
    export DATABASE_URL=postgres://execution:execution@db:5432/execution
    # A test run is not an install: it sends no telemetry.
    override="$(mktemp)"
    cat > "$override" <<'YAML'
services:
  app:
    env_file: !reset []
    environment:
      TELEMETRY_DISABLED: "true"
      DISABLE_SCHEDULED_JOBS: "true"
YAML
    files=(-f docker-compose.yml -f "$override")
    trap '$compose "${files[@]}" down -v --rmi local >/dev/null 2>&1 || true; rm -f "$override"' EXIT

    $compose "${files[@]}" up -d --build
    up=0
    for _ in $(seq 1 60); do
      if curl -fsS "http://localhost:$PORT/api/health" >/dev/null 2>&1; then up=1; break; fi
      sleep 2
    done
    if [ "$up" != 1 ]; then
      echo "the server did not answer on port $PORT within two minutes" >&2
      $compose "${files[@]}" logs --tail 80 app >&2
      exit 1
    fi

    node --input-type=module -e '
      import { randomBytes } from "node:crypto";
      const base = `http://localhost:${process.env.PORT}`;
      const expect = (ok, what) => { if (!ok) { console.error(`boot check failed: ${what}`); process.exit(1); } };

      const page = await fetch(base + "/");
      expect(page.status === 200 && (page.headers.get("content-type") ?? "").includes("text/html"), "the app page is not served");

      const signUp = (who) => fetch(base + "/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: `ci-${who}-${Date.now()}@example.test`,
          password: randomBytes(18).toString("base64url") + "aA1!",
          fullName: "CI Check",
        }),
      });
      const signupOpen = async () => (await (await fetch(base + "/api/auth/signup-options")).json()).data.signupOpen;

      expect((await signupOpen()) === true, "sign up is not open on a new install");
      const signup = await signUp("first");
      // The API answers { success, data } (2026-11-14 for sign up).
      const account = (await signup.json()).data ?? {};
      expect(signup.status === 201 && account.accessToken, `sign up answered ${signup.status}`);

      const list = await fetch(base + "/api/workspaces", { headers: { authorization: `Bearer ${account.accessToken}` } });
      const { workspaces = [] } = (await list.json()).data ?? {};
      expect(list.status === 200 && workspaces.length === 1, `the workspace list answered ${list.status} with ${workspaces.length} workspace(s)`);

      // A new owner can create and read a plan without a provider key.
      const workspaceId = workspaces[0].id;
      const headers = { authorization: `Bearer ${account.accessToken}`, "x-workspace-id": workspaceId, "content-type": "application/json" };
      const goals = ["Activated teams", "Resolved cases", "Renewals"].map(title => ({ title, from: 0, to: 10 }));
      const save = () => fetch(base + "/api/onboarding/quick-start", {
        method: "POST", headers, body: JSON.stringify({ keyResults: goals }),
      });
      expect((await save()).ok, "the owner could not save three goals");
      expect((await save()).status === 409, "a repeated save created another plan");
      const prs = await fetch(base + "/api/workspaces/" + workspaceId + "/github/pull-requests", { headers });
      const result = (await prs.json()).data;
      expect(result?.keyResults?.length === 3 && !result.appConfigured, "fresh workspace did not retain three goals without GitHub");
      // The first account owns the install. Everyone after it joins by invite.
      const second = await signUp("second");
      const refusal = await second.json();
      expect(second.status === 403 && refusal.code === "signup_closed", `a second sign up answered ${second.status}`);
      expect((await signupOpen()) === false, "the sign up options still say open after the first account");
      console.log("boot check passed: the image builds, the server starts, the first sign up works, three goals persist without an AI key, the second signup is refused");
    '
    ;;

  *)
    echo "usage: .github/ci.sh test|boot" >&2
    exit 2
    ;;
esac
