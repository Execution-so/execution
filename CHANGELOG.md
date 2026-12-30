# Self-hosted release notes

## Release candidate · 2026-12-30

- Follow the [first-run guide](README.md#first-run) to explore a sample plan or connect a GitHub pull request to a goal.
- Signing out now works with an empty logout request. Task filters and the New task form use the same compact controls.
- Pace can look up multiple Linear issue IDs in one request. If a built-in task shares an ID, specify which tracker to use.
- Run `npm run verify` with a prepared disposable test database to check a contribution and build this edition.

## Release candidate · 2026-12-25

Start with a working plan even without an AI provider. Quick start lets you enter three goals, connect a GitHub App and assign a pull request to a goal. You can also start with sample data.

- Track tasks and cycles alongside your goals. Pace can look up a built-in key such as ENG-1. If a connected tracker uses the same key, name the tracker in your question.
- Rank roadmap ideas, schedule initiatives and add milestones. Review recent changes and compare task-linked merges with Key Result measurements. You can preview the snapshot before sending it to Pace.
- Add one agent member, assign work and connect through [HTTP MCP](docs/agent-access.md). Give each agent its own key.
- A failed conversation start preserves the draft. Retrying an identical task write within the same turn avoids duplicate work. Check existing tasks before repeating a request in another turn.
- Jira reports a missing accessible site at connection time. Password recovery shows a retry message if the server declines the request.
- The [backup tool](docs/backup.md) saves the included PostgreSQL database and application volume. Restore to an empty project.

### Before you upgrade

Migration 0020 disables existing public roadmap links. Tell editors before upgrading. Afterward, preview each roadmap, create a new link and share it with its intended audience.

Keep your old checkout, project name, environment settings and an encrypted backup. The new server applies migrations on startup. Check the original account, goals and connected tools after restart. For a rollback, restore the matching backup into an empty installation of the previous version. An external database needs its own backup procedure.

### Operating limits

Use one application instance. The first account owns the install and subsequent signups require an invitation by default. AI calls use your provider account. Localhost supports GitHub polling. Incoming GitHub webhooks need an address GitHub can reach. See [setup](README.md), [troubleshooting](docs/troubleshooting.md) and [private reporting](SECURITY.md).
