# Agent access: API, MCP server and CLI

A coding agent, a script or a CI job can ask Execution.so what matters most right now, check a piece of work against the goals, and report progress. There are three ways in, and they are the same four calls underneath:

- an HTTP API,
- an MCP server, for agents that speak the Model Context Protocol,
- a command line tool.

All three use an API key.

## Assign tasks to a coding agent

In **Settings → Members**, an owner or admin can add one agent to the self-hosted workspace. Give the agent a name and team. The person adding it is its sponsor. Copy the connection command once and use it in the agent client. Keep the key private. Regenerate it from Members if you lose it. Use HTTPS for remote connections.

For an HTTP MCP client use the server URL followed by `/mcp` and the header `Authorization: Bearer <agent-key>`. This is a separate identity from a workspace API key. A client on a different computer cannot reach your server at its own localhost address.

1. Assign the agent a test task in the tracker.
2. Ask it to run `list_my_tasks` and read the task with `get_task`.
3. Ask it to add a comment with `comment_on_task` or change the status with `update_task`. Verify the change in the tracker.
4. Remove the agent in Members when you no longer need it. The task stays in the workspace.

The agent can read workspace tasks and update only those assigned to it. Check-in proposals require a hosted paid plan. Use the workspace key below for the separate API, local MCP server and CLI.

## API keys

A workspace owner or admin creates keys in **Settings**, **API keys**, **Generate API Key**.

- The key is shown once. The server keeps only a hash of it, so a lost key cannot be recovered: revoke it and make a new one.
- A key looks like `gv_` followed by 64 hex characters.
- A key belongs to one workspace, not to a person. It can read that workspace's goals and write check-ins to it, and nothing else.
- **Revoke** stops a key at once.
- Send it on every request as a header:

  ```
  Authorization: Bearer gv_...
  ```

## HTTP API

The base address is `<APP_URL>/api/v1/control-plane`, where `<APP_URL>` is the address of your server, for example `http://localhost:3000`.

```bash
curl -H "Authorization: Bearer $KEY" http://localhost:3000/api/v1/control-plane/priorities
```

Every answer is JSON. A call that worked answers `{ "success": true, "data": ... }`. Every call is written to the workspace's audit log (reading that log in Settings is a Cloud feature).

### `GET /priorities`

The key results that are not yet achieved, most urgent first, from plans that are active.

| Query | |
| --- | --- |
| `teamId` | Optional. Only this team's plans. |

`data` holds `priorities` (at most 50), `totalActiveKRs`, `atRiskCount` and `behindCount`. Each priority has:

| Field | |
| --- | --- |
| `keyResultId`, `keyResultTitle` | The key result. |
| `objectiveTitle`, `planName`, `teamId` | Where it sits. |
| `status` | `not_started`, `on_track`, `at_risk` or `behind`. |
| `progressPercentage` | 0 to 100. |
| `priorityScore` | 0 to 100, higher is more urgent. Status counts for 40%, how much of the plan's period has passed for 30%, and the forecast for 30%. |
| `achievementProbability` | A forecast, or `null`. Forecasts are a paid feature, so here it is `null` and the score uses a neutral value in its place. |
| `owner` | The owner's user id. |
| `targetDate` | The end of the plan's period. |

### `GET /alignment-check`

Asks the AI model how well a piece of proposed work fits the current goals. It needs an AI key on the server (README, "AI key").

| Query | |
| --- | --- |
| `description` | Required. The work, in a sentence or two. |
| `teamId` | Optional. Only this team's plans. |

`data` holds `alignmentScore` (0 to 100), `relatedKeyResults` (each with `keyResultId`, `keyResultTitle`, `objectiveTitle` and `relevanceScore`), `potentialConflicts` (each with `initiativeId`, `initiativeName` and `reason`) and a one or two sentence `recommendation`.

With no AI key the answer is `503` and `"No AI key is configured for this workspace"`.

### `POST /report-progress`

Records a check-in on one or more key results of an initiative.

```bash
curl -X POST http://localhost:3000/api/v1/control-plane/report-progress \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"initiativeId":"...","metrics":[{"keyResultId":"...","currentValue":42,"note":"Deployed the new signup flow"}]}'
```

| Body field | |
| --- | --- |
| `initiativeId` | Required. |
| `metrics` | A list of `{ keyResultId, currentValue, note }`. `currentValue` is the key result's new value, a number. `note` is optional and becomes the check-in's comment. |
| `progressUpdate` | Optional text. It is used as the comment of any check-in that has no `note` of its own. |

`data` holds the `initiative` (`id`, `title`, `status`), `krUpdates` (the check-ins that were recorded, each with `keyResultId` and `newValue`) and a `message` that says the same in a sentence.

Three things to know:

- **Only key results linked to the initiative are updated.** A metric for any other key result is skipped, and `message` says how many were.
- **A report with no metric records nothing.** `progressUpdate` on its own is not stored. `message` says so.
- A check-in recorded this way moves the key result's value, progress and status like any other. In the app it is listed with the key result's check-ins under the name Pace.

An initiative that is not in the key's workspace answers `404`.

### `GET /context`

Recent activity in the workspace, for an agent that wants background before it starts.

| Query | |
| --- | --- |
| `query` | Optional. A question. With an AI key on the server, the answer gains `relevanceSummary`: a short reply to the question, drawn from the rest of the answer. |

`data` holds four more fields. `recentActivity` is the ten most recent events of the last seven days, as text; calls to this API are not counted. `strategyPatterns`, `documentInsights` and `decisions` are filled by paid features (the Strategy Graph, Documents and the decision log), so in this edition they are empty or say there is nothing yet.

### Limits and errors

- **60 requests a minute for each workspace**, across all of its keys. Past that the answer is `429` with a `Retry-After` header in seconds.
- A missing, malformed, revoked or expired key answers `401`.
- A request with a missing or malformed field answers `400`.
- An error has an `error` field with a sentence in it. Errors raised by a route also carry `"success": false`.

### Cloud only: `GET /capacity`

Execution.so Cloud's paid plans add a fifth call, `/capacity`: team load and forecast slips. It is not part of this repository. Here it answers `404`.

## MCP server

The MCP server is a small program that runs next to your agent, on your own machine, and passes its calls to the HTTP API. It speaks MCP over standard input and output.

It is not inside the Docker image. Run it from a copy of this repository, with Node 24:

```bash
git clone https://github.com/execution-so/execution.git
cd execution
npm ci
```

Then tell your agent how to start it. Most MCP clients take a block like this one:

```json
{
  "mcpServers": {
    "execution": {
      "command": "npm",
      "args": ["--prefix", "/path/to/execution", "run", "--silent", "mcp"],
      "env": {
        "GETVELOCITY_API_KEY": "gv_...",
        "GETVELOCITY_API_URL": "http://localhost:3000"
      }
    }
  }
}
```

`--silent` matters: without it npm prints a banner into the stream the agent reads.

| Setting | |
| --- | --- |
| `GETVELOCITY_API_KEY` | Required. An API key. |
| `GETVELOCITY_API_URL` | Your server's address. The default is `http://localhost:3000`. |

The settings and the tools keep the product's earlier name, GetVelocity.

| Tool | Call | Input |
| --- | --- | --- |
| `getvelocity_priorities` | `GET /priorities` | `teamId` (optional) |
| `getvelocity_alignment_check` | `GET /alignment-check` | `description`, `teamId` (optional) |
| `getvelocity_report_progress` | `POST /report-progress` | `initiativeId`, `progressUpdate` (optional), `metrics` (optional) |
| `getvelocity_context` | `GET /context` | `query` (optional) |
| `getvelocity_capacity` | `GET /capacity` | `teamId` (optional). Cloud's paid plans only: against this edition it says so. |

Each tool returns the `data` part of the API's answer as JSON text.

## CLI

The same calls from a terminal. Like the MCP server, it runs from a copy of this repository after `npm ci`.

```bash
npm run cli -- configure --api-key gv_... --url http://localhost:3000
npm run cli -- priorities
npm run cli -- alignment "Rebuild the signup flow"
npm run cli -- report-progress --initiative <initiative id> --metrics "<key result id>:42"
npm run cli -- context --query "What changed this week?"
```

The `--` after `npm run cli` is needed: without it npm keeps the flags for itself.

| Command | Flags |
| --- | --- |
| `configure` | `--api-key <key>`, `--url <address>`. Saves both. |
| `priorities` | `--team <team id>` |
| `alignment "<description>"` | `--team <team id>` |
| `report-progress` | `--initiative <id>` (required), `--metrics "<key result id>:<value>,..."` |
| `context` | `--query "<question>"` |
| `capacity` | Cloud's paid plans only. |
| `help` | |

Add `--json` to any command to print the API's answer as it came.

`configure` writes `~/.getvelocity/config.json`, readable only by you. `GETVELOCITY_API_KEY` and `GETVELOCITY_API_URL` in the environment win over that file, which suits a CI job.
