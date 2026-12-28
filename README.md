# Execution.so

Execution.so links company goals to the work that ships. Plans hold objectives and key results, initiatives carry the work, and connectors to GitHub, Linear and Jira show whether the work is moving the goals. Pace, the built-in AI assistant, answers questions about all of it with your own model key.

This repository is the free edition, under the AGPL-3.0 licence. You can run it on your own server for any number of users.

[Release notes](CHANGELOG.md) · [Troubleshooting](docs/troubleshooting.md) · [Backup and restore](docs/backup.md)

## Install

You need Docker with Docker Compose 2.24 or newer.

```bash
git clone https://github.com/execution-so/execution.git
cd execution
docker compose up -d
```

If you downloaded the source archive, extract it and run `docker compose up -d` from the directory containing `docker-compose.yml`. No Git checkout is needed.

The first start builds the app, which takes a few minutes. Then open http://localhost:3000 and create the first account. That account owns the workspace, and sign up closes behind it: everyone after joins by an invite link from **Settings**, **Team members**.

Nothing else is required. The server creates its database, and it generates its own secrets on first start.

### First run

Quick start opens first. You can enter goals or explore a sample plan without an AI key. With a key you can also ask Pace to interview you and draft a plan.

- **Start with three Key Results.** Write up to three numbers your team wants to move and connect GitHub. The pull requests your team opens then show under the Key Result each one serves. Connecting needs a GitHub App for your server, and the same page has GitHub create it with you in two steps ([docs/connectors.md](docs/connectors.md) has the details); your Key Results are saved either way.
- **Start with sample data.** It fills the workspace with one sample plan that you can delete later.

### Try one complete workflow

1. Enter three goals in Quick start and save them. For example, enter “Trial activations” with a start of 10 and a target of 20. If you have no GitHub account, continue to the dashboard and record a check-in.
2. To try pull requests, open the app at the exact address in `APP_URL`. From the first workspace, create a GitHub App, approve its read permissions and choose a repository with a recent pull request. [Connector setup](docs/connectors.md) also covers organization access.
3. Find that pull request, choose the goal it supports and reload. It should stay under that goal. Leave unrelated work unassigned.
4. Add an AI key when you want to try Pace. Ask “Which pull requests support Trial activations?” and compare the answer with your list.

### Settings

Every setting is optional and documented in `.env.example`. Copy it to `.env`, change what you need, then run `docker compose up -d` again. The ones most installs want:

| Setting | What it does |
| --- | --- |
| `APP_URL` | The address people open in their browser. Invite and password reset links use it, and connected tools send the browser back to it. |
| `MY_ANTHROPIC_KEY`, or the `AI_*` group | Turns Pace on, with Anthropic or any OpenAI-compatible endpoint, including a local model. |
| `SMTP_URL` and `EMAIL_FROM` | Sends email. Without them, invite links are shown to the admin who creates them and password reset links go to the server log. |
| `LINEAR_*`, `JIRA_*`, `GITHUB_APP_*` | Let workspaces connect Linear, Jira and GitHub. See Work tools below. |
| `GITHUB_CLIENT_*`, `GOOGLE_CLIENT_*` | Add sign in with GitHub or Google. |
| `OPEN_SIGNUP` | `true` lets anyone who can reach the server create an account. Without it, only the first account can sign up and the rest are invited. |

The server listens on this machine only (`127.0.0.1`), because until the first account exists, anyone who can reach it can claim it. To share it, create that account first, then put a reverse proxy with HTTPS in front of port 3000 and set `APP_URL` to the public address. `BIND=0.0.0.0` opens the port on every network interface.

### AI key

Pace answers with a model that you pay for. The key can come from three places:

- **Anthropic, for the whole server.** Set `MY_ANTHROPIC_KEY` in `.env`.
- **Any OpenAI-compatible endpoint, for the whole server.** That covers OpenAI, OpenRouter and a model on your own machine. Set the `AI_*` lines in `.env`; `.env.example` explains each one.
- **One workspace's own Anthropic key.** A workspace admin pastes it under **Settings**, **AI usage**, **Bring your own API key**. That workspace then uses it in place of the server's.

With no key the server still runs: goals, check-ins, the roadmap and the work tools need none. Pace says that the server has no key.

### Work tools

GitHub, Linear and Jira connect in two steps. For Linear and Jira, register the app and put its credentials in `.env`. After that, a workspace admin chooses **Connect** on the Integrations page. For GitHub the first step needs no `.env`: the owner chooses **Create the GitHub App** on the Integrations page and GitHub registers the app for the server. [docs/connectors.md](docs/connectors.md) has the steps for each tool, what each one reads, and how to add sign in with GitHub or Google.

### Agent access

Add one coding agent in **Settings → Members** and assign it tasks. The agent connects over HTTP at `/mcp` with its own key. It can update its assigned tasks and comment on them. A coding agent, a script or a CI job can also ask what matters most right now, check a piece of work against the goals and report progress. It does so through an HTTP API, an MCP server or a command line tool, with an API key from **Settings**, **API keys**. [docs/agent-access.md](docs/agent-access.md) covers all three.

### Upgrade

First [back up both Docker volumes](docs/backup.md). Keep the same project name and configuration. For an archive install, extract the new version separately, copy your original `.env`, set `COMPOSE_PROJECT_NAME` to the existing project and run only the second command.

```bash
git pull --ff-only
docker compose up -d --build
```

Database changes are applied when the server starts. Verify that you can sign in and see your original workspace after the upgrade.

### What to keep safe

Two Docker volumes hold everything: `db-data` is the database, and `app-data` holds the generated secrets. One of those secrets encrypts the credentials of connected tools. If you lose `app-data`, everyone signs in again and every connector has to be reconnected. It also holds the credentials of a GitHub App created from the Integrations page; without them you create and install a new app.

### Telemetry

Once a day a self-hosted server sends an anonymous ping to execution.so, so we can see how many installs exist and which versions they run. The first one goes out ten minutes after the server starts, once someone has signed up. It carries three things:

- An install id: a one-way hash of your first workspace's internal id. It cannot be turned back into anything on your server.
- The version you run.
- Ten row counts: workspaces, users, plans, key results, initiatives, check-ins, Pace messages, GitHub App installations, Linear connections and Jira connections.

No names, no email addresses, no content. We keep the id, the version and the counts. The address a ping came from is not saved with them. The whole payload is defined in `shared/telemetry.ts` and sent by `server/lib/telemetry.ts`.

To turn it off, add this line to `.env` and restart:

```
TELEMETRY_DISABLED=true
```

`DO_NOT_TRACK=1` does the same.

## Free and paid

The free edition runs on your own server. Hosted workspaces start with a 14-day Team trial, then require a paid plan. Some features in the paid column require Business.

| Area | Free (self-hosted) | Paid (Execution.so Cloud) |
| --- | --- | --- |
| Goals | Plans, objectives, key results, initiatives, check-ins, tasks and cycles | Plus sub-plans and links between plans |
| Teams | One team | Up to three teams on Team, unlimited on Business |
| Views | Roadmaps, personal views, priorities, milestones, momentum dashboard, blockers | Plus Strategy Map, forecasts, Strategy Rooms |
| Work tools | GitHub App, Linear, Jira | Plus Slack and a catalog of other apps |
| Pace | Chat, with your own AI key | Plus memory, narratives that write themselves, documents |
| Drift | Simple rules: stale goals, blocked work, and each Monday a count of unowned and stalled work in GitHub, Linear and Jira | Drift Radar, with a nightly review |
| Pace actions | Inside Execution.so only | Writes to your work tools, each one approved by you first |
| Agent access | API, MCP server, CLI and one agent member | Plus team capacity and additional agent members |
| Support | Community, in GitHub Discussions | Email |

Two promises:

1. A free feature never moves to paid.
2. Self-hosting has no user limit.

## Plan work on a roadmap

Open **Roadmap** and choose **Priorities and milestones**. Add an idea to Now, Next or Later and rank it with the arrows. Moving it leaves delivery dates alone. Choose **Schedule** when you have dates and a Key Result. Removing a priority leaves its initiative in place. Milestones are shared within the workspace.

Use **My work** for initiatives you own or are assigned to. Search and save personal filters without changing the team's view. Editors can preview shared settings in Configure and choose **Save for everyone**. The **By start date** board uses the next 90 days for Next. Moving an initiative there changes its dates.

Choose **Review roadmap** on a saved view or the priorities board. Open an initiative and choose **Review initiative** to focus on one item. **History** shows recent shared changes. **Delivery** separates pull requests linked through tasks from those linked only to a Key Result. **Impact** previews how a later finish affects dependent work without changing any dates.

**Key Results** shows measurements before and after work. Editors can record a shared check-in for a manually tracked result. The review works without an AI key. With Pace configured, expand **Ask Pace for a briefing** to inspect the message before sending it. Reviews stay inside the workspace and are excluded from public links.

**Public links** let anyone with the address see the reviewed work. Check the preview for sensitive titles. Private and archived plans stay out. Including drafts requires an explicit choice. Private plans are still visible to workspace members. Titles, dates, progress and dependencies can change on an active link. Review and replace the link to add work or after changing grouping, color or progress display. Links created before migration 0020 require a new review and a replacement link. Set `DISABLE_ROADMAP_SHARING=true` and restart to disable public links on this server. Revoke links before re-enabling sharing if you want them to stay closed.

## Development

You need Node 24 and PostgreSQL 16 with the pgvector extension.

```bash
npm ci
cp .env.example .env   # set DATABASE_URL and the four secrets, and add SELF_HOSTED=true
npm run dev            # http://localhost:3000
```

With `SELF_HOSTED=true` the server builds its own tables when it starts. After you change `shared/schema.ts`, run `npm run db:generate` and commit the new file in `migrations/`. That file is how every existing install gets the change.

**The test database.** `npm test` writes workspaces and users to the database in `DATABASE_URL` and does not remove them. Point it at a database you can throw away, never at one that holds real data. An empty database gets its tables with the command below, which reads no `.env`, so name the database on the line:

```bash
DATABASE_URL=postgres://user:password@localhost:5432/scratch SELF_HOSTED=true npx tsx server/scripts/provision-test-db.ts
```

See `CONTRIBUTING.md` before you open a pull request, and `SECURITY.md` to report a vulnerability.

## Licence

Copyright (C) 2026 Sohaib Thiab.

AGPL-3.0. See `LICENSE`. The name and logo are covered by `TRADEMARK.md`.
