# Connect GitHub, Linear and Jira

The free edition connects three work tools. All three are read-only: this edition never writes to a tool.

| Tool | What Execution.so reads | How it connects |
| --- | --- | --- |
| GitHub | Commits, pull requests, deployments and releases on the repositories you pick | A GitHub App, which GitHub creates for your server or you register by hand |
| Linear | Issues, and the progress of a project linked to an initiative | An OAuth application that you register |
| Jira Cloud | Issues, and the progress of a project linked to an initiative | An OAuth 2.0 integration that you register |

Connecting has two halves:

1. **Once per server.** Whoever runs the server registers an app with the tool and puts its credentials in `.env`. One registration serves every workspace on the server.
2. **Once per workspace.** A workspace owner or admin opens **Integrations** in Execution.so and chooses **Connect**.

Until the first half is done, Connect on a Linear or Jira tile answers "Linear is not set up on this server" (or Jira), and Connect on the GitHub tile has nothing to send you to.

For GitHub the server can do the first half with you, with nothing to put in `.env`: see [the short way](#the-short-way-github-creates-the-app) below.

## Before you start: `APP_URL`

Each tool sends the browser back to your server after you approve access, so it needs your server's address, and it must match `APP_URL` exactly: the same scheme, host and port, with no trailing slash.

- On your own machine with the default settings, `APP_URL` is `http://localhost:3000`.
- Anywhere else, set `APP_URL` in `.env` to the address people type into their browser, for example `https://execution.example.com`.

The steps below write `<APP_URL>` where that address goes. After every change to `.env`, run `docker compose up -d` again.

## Linear

1. In Linear, create an OAuth application at <https://linear.app/settings/api/applications/new>. Linear's own guide is at <https://linear.app/developers/oauth-2-0-authentication>.
2. Give it this redirect (callback) URL:

   ```
   <APP_URL>/api/integrations/callback/linear
   ```

3. Copy the client ID and client secret into `.env`:

   ```
   LINEAR_CLIENT_ID=...
   LINEAR_CLIENT_SECRET=...
   ```

4. Restart, then open **Integrations** in Execution.so, choose Linear and **Connect**. Linear asks you to approve read access (the `read` scope). That is all this edition asks for.

What is read:

- When you connect, and again once a day: your Linear organization's name and its teams.
- When you link an initiative to a Linear project: the list of projects.
- Every hour, for each linked project: its issues (identifier, title and state), up to 2,000 per project. The initiative's progress is worked out from them. **Sync Now** on a linked initiative does the same on demand.
- When you ask Pace about Linear work: an issue search.

## Jira

Jira Cloud only. Jira Server and Data Center are not supported.

1. Open the Atlassian developer console at <https://developer.atlassian.com/console/myapps/>, choose **Create**, then **OAuth 2.0 integration**. Atlassian's own guide is at <https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/>.
2. Under **Permissions**, add the Jira API with these two scopes:

   ```
   read:jira-work
   read:jira-user
   ```

3. Under **Authorization**, choose **Configure** next to OAuth 2.0 (3LO) and enter this callback URL:

   ```
   <APP_URL>/api/integrations/callback/jira
   ```

4. Under **Settings**, copy the client ID and secret into `.env`:

   ```
   JIRA_CLIENT_ID=...
   JIRA_CLIENT_SECRET=...
   ```

5. A new Atlassian app is private: only the account that created it can approve it. If someone else will connect Jira, turn on sharing under **Distribution** first.
6. Restart, then open **Integrations** in Execution.so, choose Jira and **Connect**. Atlassian asks you to approve the two read scopes and `offline_access`. That last one is what lets the server renew its access without asking you again every hour.

What is read:

- When you connect, and again once a day: the Jira sites your account can reach, and the first 50 projects of one of them. **If your account can reach more than one Jira site, the first one Atlassian lists is used.** There is no site picker yet.
- Every hour, for each project linked to an initiative: its issues (summary and status), up to 2,000 per project. **Sync Now** on a linked initiative does the same on demand.
- When you ask Pace about Jira work: an issue search.

## GitHub

GitHub connects through a GitHub App, which you install on the repositories you choose. A server needs one app of its own, and there are two ways to get it.

### The short way: GitHub creates the app

1. Sign in to Execution.so at the address in `APP_URL`, as the owner or an admin of the first workspace made on the server.
2. Open **Integrations**. While the server has no GitHub App, the page shows **Set up GitHub**. The quick start at `<APP_URL>/onboarding/goals` shows the same thing as its second step.
3. Leave the organization field empty to put the app under your own GitHub account. To put it under an organization you own, type the organization's name as it shows in its GitHub address.
4. Choose **Create the GitHub App**. GitHub shows the app's name, which you can change, and asks you to confirm.
5. GitHub sends you back to your server, which keeps the app's credentials and sends you on to GitHub once more, this time to choose the repositories the app may read. Then you land where you started, connected.

The app is the one the steps by hand describe: read-only on the same permissions, and installable only on the account that owns it.

Good to know:

- **Nothing goes in `.env`, and nothing restarts.** The app's ID, private key and webhook secret are kept in the `app-data` volume, in `/data/github-app.json`, beside the server's generated secrets. Back that volume up. Without Docker, set `DATA_DIR` to a directory the server can write to.
- **Who sees it.** Only the owner or an admin of the first workspace, and only while the server has no GitHub App at all. If any `GITHUB_APP_*` line is set in `.env`, the server takes it that you are registering by hand and offers nothing.
- **The page has to be open at `APP_URL`.** GitHub sends the browser back to that address. Opened at any other, the page says so and offers no button.
- **On an address GitHub cannot reach, the app is created without a webhook.** That is `localhost`, a private network address, or a name only your network knows. The pull request list needs no webhook. To add the live feed once the server has a public address, open the app's settings on GitHub, set **Webhook URL** to `<APP_URL>/api/integrations/github/webhook`, turn **Active** on, and under **Permissions & events** subscribe to **Push**, **Pull request**, **Deployment status** and **Release**. The **Webhook secret** is the one your server already holds:

  ```bash
  docker compose exec app node -p 'require("/data/github-app.json").GITHUB_APP_WEBHOOK_SECRET'
  ```

- **If the trip fails part way,** the page says so when you come back. GitHub may have created the app all the same. Delete it there (**Developer settings**, **GitHub Apps**, the app, **Advanced**) before you try again.
- **To start over,** delete the app on GitHub, then remove the stored credentials and restart. **Set up GitHub** is offered again.

  ```bash
  docker compose exec app rm /data/github-app.json
  docker compose restart app
  ```

### By hand

1. In GitHub, open **Settings** (yours, or your organization's), then **Developer settings**, **GitHub Apps**, **New GitHub App**. GitHub's own guide is at <https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app>.
2. Fill in the form:

   | Field | Value |
   | --- | --- |
   | GitHub App name | Any name. GitHub turns it into the app's address, `https://github.com/apps/<slug>`. Keep the `<slug>` part for step 4. |
   | Homepage URL | `<APP_URL>` |
   | Callback URL | Leave empty. |
   | Request user authorization (OAuth) during installation | Off |
   | Setup URL | `<APP_URL>/api/integrations/github/callback` |
   | Redirect on update | On |
   | Webhook, Active | On |
   | Webhook URL | `<APP_URL>/api/integrations/github/webhook` |
   | Webhook secret | A long random string, for example from `openssl rand -hex 32`. Keep it for step 4. |
   | Where can this GitHub App be installed? | Only on this account |

3. Give it these repository permissions, all **Read-only**, and subscribe to these events:

   | Repository permission | Why |
   | --- | --- |
   | Contents | Commits, and the Push and Release events |
   | Pull requests | Pull requests, and the Pull request event |
   | Deployments | The Deployment status event |
   | Issues | Open issues, read only by the first interview's optional reading of your tools (off unless `ONBOARDING_SIGNAL_ENGINE_ENABLED=true`) |
   | Metadata | GitHub adds this one itself |

   Events: **Push**, **Pull request**, **Deployment status**, **Release**.

4. Create the app. On its page, note the **App ID**, then choose **Generate a private key**, which downloads a `.pem` file. Put four lines in `.env`:

   ```
   GITHUB_APP_ID=123456
   GITHUB_APP_SLUG=the-slug-from-step-2
   GITHUB_APP_WEBHOOK_SECRET=the-secret-from-step-2
   GITHUB_APP_PRIVATE_KEY=...
   ```

   The private key has to fit on one line. This prints it that way:

   ```bash
   base64 < your-app.private-key.pem | tr -d '\n'
   ```

5. Restart, then open **Integrations** in Execution.so, choose GitHub and **Connect**. GitHub asks which repositories the app may read, then sends you back.

6. Open **Pull Requests**. The pull requests your team merged in the last 30 days, and the open ones still moving, are listed at the top. Place each under the Key Result it serves, or choose **Ask Pace to sort** (that button needs an AI key) and save what it proposes.

Three things to know:

- **The pull request list works on `localhost`.** The server asks GitHub for it when the page opens and when you choose **Refresh**, at most once a minute, so it needs no webhook.
- **Webhooks need a public address.** Pace can read commits and pull requests from any server, because the server calls GitHub. The live feed (pushes, pull requests, successful deployments and published releases showing up on the initiative their repository is mapped to) arrives the other way, from GitHub to your Webhook URL. A server that only listens on `localhost` never receives it.
- **One installation belongs to one workspace.** An installation that is already linked to a workspace cannot be linked to a second one.

## Sign in with GitHub or Google

This is separate from the GitHub App above: it lets people sign in to Execution.so with an account they already have. Each button appears on the sign in page only when its two lines are set.

| Provider | Lines in `.env` | Callback URL to register | Asks for |
| --- | --- | --- | --- |
| GitHub (an OAuth app, not a GitHub App) | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `<APP_URL>/api/auth/github/callback` | `user:email` |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `<APP_URL>/api/auth/google/callback` | `openid email profile` |

## If something goes wrong

- **"Linear is not set up on this server" (or Jira).** The two lines for that tool are missing from `.env`, or the server was not restarted after you added them.
- **The tool says the redirect or callback URL does not match.** `APP_URL` and the URL you registered differ. Compare them character by character, including `http` against `https` and the port.
- **A connection that worked now shows an error.** The tool stopped accepting the stored access, for example because it was revoked there. Disconnect on the Integrations page and connect again.
- **You moved or lost the `app-data` volume.** The key that encrypts stored tool credentials lived there, so every connection has to be made again (README, "What to keep safe").
