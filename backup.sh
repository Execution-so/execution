#!/usr/bin/env bash
# Run from the checkout with the same Compose project and .env as the app.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
compose() {
  if docker compose version >/dev/null 2>&1; then docker compose "$@"; else docker-compose "$@"; fi
}
dest=${2:?Usage: ./backup.sh backup-or-restore /absolute/path/outside/the/checkout}
[[ "$dest" = /* ]] || { echo "Use an absolute path" >&2; exit 2; }
# A custom database needs its own backup and restore procedure.
check_database='test "$DATABASE_URL" = "postgres://execution:execution@db:5432/execution" || { echo "External database configured. Use your database provider backup procedure." >&2; exit 1; }'
case "$1" in
  backup)
    compose exec -T app sh -ec "$check_database"
    mkdir -m 700 "$dest"
    compose stop app
    trap 'compose start app' EXIT
    compose exec -T db pg_dump -Fc -U execution execution > "$dest/database.dump"
    compose run --rm -T --no-deps --entrypoint sh app -ec 'test -s /data/secrets.env; tar -C /data -cf - .' > "$dest/application.tar"
    test -s "$dest/database.dump"; test -s "$dest/application.tar"
    (cd "$dest"; shasum -a 256 database.dump application.tar > SHA256SUMS)
    echo "Backup complete. Store the .env file separately with the backup."
    ;;
  restore)
    # Require a separate, empty installation. Never replace existing volumes.
    (cd "$dest"; shasum -a 256 -c SHA256SUMS)
    test -z "$(compose ps -q app)" || { echo "Use an empty installation." >&2; exit 1; }
    compose up --wait -d db
    tables=$(compose exec -T db psql -XAt -v ON_ERROR_STOP=1 -U execution -d execution -c "select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')")
    [[ "$tables" = 0 ]] || { echo "Database is not empty. Stopping." >&2; exit 1; }
    compose run --rm -T --no-deps --entrypoint sh app -ec "$check_database;"' test -z "$(ls -A /data)" || { echo "Application volume is not empty." >&2; exit 1; }; tar -xf - -C /data; test -s /data/secrets.env' < "$dest/application.tar"
    compose exec -T db pg_restore --no-owner --exit-on-error --single-transaction -U execution -d execution < "$dest/database.dump"
    echo "Restored. Start the app and verify the original account before directing traffic here."
    ;;
  *) echo "Use backup or restore." >&2; exit 2 ;;
esac
