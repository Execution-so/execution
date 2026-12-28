# Back up and restore a Docker installation

Use the included PostgreSQL service and the same Compose project and environment you use to start the app. For an external database, use its backup procedure and save the application volume separately. The script needs Bash, Docker Compose and shasum.

## Before upgrading

Choose a new directory outside the checkout. The backup stops the app while it copies the database and the application volume, then starts it again. Keep your original .env separately. Both the backup and .env contain private data and credentials. Store them encrypted and limit access.

```bash
./backup.sh backup "$HOME/execution-before-upgrade"
```

The directory contains database.dump, application.tar and SHA256SUMS. Copy all three to protected storage. Keep the previous version of the application available until you verify the upgrade.

## Restore into a new installation

Use only a trusted backup. Use a separate checkout and a new project name. Restore the same .env, including any manually supplied encryption key. Use the same software version or a newer one. Keep the original installation intact until you verify the restored copy. Disconnect external traffic and disable scheduled jobs for a rehearsal.

```bash
export COMPOSE_PROJECT_NAME=execution-restored
export PORT=3101
docker compose build app
./backup.sh restore "$HOME/execution-before-upgrade"
docker compose up -d
```

The script verifies the checksums and refuses a running app, occupied application volume or nonempty database. Open http://localhost:3101 and sign in with the original account. Check the workspace name, a known task and connection settings. A fresh signup screen means the wrong database is attached. Stop there and verify the project name and volumes. Restore normal job settings and APP_URL before switching traffic. Never run two copies of the same installation against your external accounts.
