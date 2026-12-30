# Execution.so

**See which pull requests support a goal, then check whether the number moved.**

Execution.so is a self-hosted planning tool for one team with unlimited users. Set measurable goals, connect GitHub, Linear or Jira, and track progress alongside the work you ship. You can also use the built-in task board and roadmap on their own.

The code is free under [AGPL-3.0](LICENSE). You provide the server. No Cloud account or AI key is required. To use Pace, the optional AI assistant, connect your own model provider or local model.

[Install](#install) · [Connect GitHub](docs/connectors.md) · [Release notes](CHANGELOG.md) · [Troubleshooting](docs/troubleshooting.md) · [Backup and restore](docs/backup.md)

![Sample plan showing three objectives, their Key Results and progress toward each target](docs/screenshots/plan.png)

## Install

Use Docker with Docker Compose 2.24 or newer. Run these commands on the computer where you want to try the app.

```bash
git clone https://github.com/Execution-so/execution.git
cd execution
docker compose up -d
```

The first build takes a few minutes. Open [localhost:3000](http://localhost:3000) and create the first account. Docker starts PostgreSQL and the app generates its own secrets. If the page is still loading, check `docker compose logs --tail=50 app`.

**Create the owner account before exposing the server.** By default only this computer can reach it. Registration closes after the first account. Invite teammates from **Settings** under **Team members**. For a remote server, see [Settings](#settings) and set `APP_URL` before connecting GitHub.

If you downloaded a source archive, extract it and run `docker compose up -d` in the folder containing `docker-compose.yml`.

### First run

Choose a path in Quick Start.

- **Explore a sample plan.** Load the example above, open an objective and inspect its Key Results. Open **Initiatives** to see which projects are blocked. You can delete the sample plan later.
- **Use your own goals.** Enter up to three Key Results. You can save them and record a check-in without connecting any tools. If you configure Pace, you can also ask it to draft a plan.

### Link your first pull request

1. Save a Key Result such as “Trial activations” with a starting value of 10 and a target of 20.
2. In Quick Start, create a GitHub App for this installation. Use the same address as `APP_URL`, which defaults to `http://localhost:3000`. Approve read access for a repository with a recent pull request. See [connector setup](docs/connectors.md) for organization permissions.
3. Find the pull request and select “Trial activations”. Reload to check that the assignment is still there. Leave unrelated work unassigned.
4. When fresh activation data arrives, record a check-in. Linking a pull request identifies the work behind a goal. The check-in measures the result.

![Initiatives showing project status with linked Key Results and a blocked churn interview program](docs/screenshots/initiatives.png)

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

The free edition runs on your own server. Execution.so Cloud is invitation-only. Invited workspaces start with a 14-day Team trial, then require a paid plan. Some features in the paid column require Business.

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
