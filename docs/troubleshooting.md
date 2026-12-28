# Troubleshooting a self-hosted install

Run these commands from the directory containing the Compose file. Keep the original project name, volumes and environment. Never remove volumes to troubleshoot an upgrade.

```bash
docker compose version
docker compose ps
docker compose logs --tail 60 app db
curl -fsS http://localhost:3000/api/health
```

Use your configured port if it differs. Inspect logs locally. Before sharing anything, remove addresses, sign-in and reset links, tokens, private names and workspace data.

| Symptom | What to check |
| --- | --- |
| Build fails or server never starts | Use Compose 2.24 or later. Check free disk space, access to image and npm registries, and that the database is healthy. On a busy port set `PORT=3100` in `.env` and run `docker compose up -d`. |
| A new account screen appears after upgrading | Stop the app. Check `docker compose ls`, the original project name and both volume names. An empty database can look like a fresh install. [Restore procedure](backup.md). |
| Registration closed | The first account already exists. Ask an owner for an invitation. Leave open signup off for private teams. |
| A reset email never arrives | Check spam and the mail provider, `SMTP_URL`, `EMAIL_FROM` and the browser address in `APP_URL`. Recreate the app after edits. Without mail configured the operator can retrieve a temporary link from the server log and pass it privately to the verified user. |
| GitHub setup unavailable | Use an owner or admin of the first workspace. Check the browser origin against `APP_URL`. Remove partial manual GitHub App settings before using automatic setup. An existing app can be installed directly. |
| No pull requests | Confirm repository access and recent activity, then use the sync button. Wait a minute between retries. Assign a pull request manually to see it under a goal. |
| Jira returns no accessible site | Use a Jira Cloud account with access to the site. Check the callback and scopes in [connectors](connectors.md), grant access and reconnect. |
| Pace cannot answer | Check the selected provider, a model with tool support and the key. For a local provider, the app runs inside Docker, where localhost refers to the container. See the example environment file. |

For help, use GitHub Discussions and include the release version, OS, Compose version and a redacted error. Report security problems [privately](../SECURITY.md).
