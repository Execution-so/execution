export const integrationsCopy = {
  header: {
    title: "Integrations",
    subtitle: "Where Pace gets its execution data, and where it can write back.",
    // For a workspace whose Pace proposes nothing in its tools (Cloud Free, self-host).
    subtitleReadOnly: "Where Pace gets its execution data.",
  },
  empty: {
    noActions: {
      title: "No agent actions yet",
      description:
        "Every action Pace proposes (Jira issues, Linear tickets, Slack messages) shows up here with its approve/reject history. Once you start using Pace's write-back, this timeline fills up.",
    },
  },
  // What the GitHub install sends back to the page it began on (Integrations,
  // the interview's connect step, the quick start).
  githubReturn: {
    installed: "GitHub is connected.",
    failed: "GitHub could not be connected. Try again?",
    alreadyLinked: "That GitHub installation is already linked to another workspace.",
    trialEnded: "GitHub was not connected: this workspace's trial ended. An owner or admin picks Team or Business to keep working.",
    // GitHub may have made the app all the same, and this server holds no key to it.
    appFailed:
      "The GitHub App could not be set up on this server. If GitHub now lists a new app in your developer settings, delete it there, then try again.",
  },
  // A self-hosted server with no GitHub App of its own yet (GithubAppSetup).
  githubApp: {
    // The GitHub tile on a server with no app, said to whoever pressed it.
    notOnServer:
      "This server has no GitHub App yet. An owner or admin of its first workspace can create one at the top of the Integrations page.",
    heading: "Set up GitHub",
    text: "This server has no GitHub App yet, and GitHub can create one for it. You confirm the app's name on GitHub, then choose the repositories to share. The app belongs to your GitHub account, is private to it, and only reads.",
    organization: "GitHub organization (optional)",
    organizationHint:
      "Leave this empty to create the app under your own account. To create it under an organization you own, type the organization's name as it shows in its GitHub address.",
    badOrganization: "That is not a GitHub organization name.",
    create: "Create the GitHub App",
    // GitHub can ask for a password or passkey first, and the app form may not
    // follow it (seen on the 2026-11-30 first run test).
    confirmHint:
      "GitHub may first ask you to confirm access. If it then shows no app form, come back here and press Create the GitHub App again.",
    creating: "Opening GitHub",
    failed: "The form for GitHub could not be made. Try again?",
    signInAgain: "Sign out and sign in again, then create the GitHub App.",
    elsewhere: (appUrl: string) =>
      `GitHub sends you back to ${appUrl}, the address in this server's APP_URL, and this page is open at another address. Open the server at ${appUrl}, or set APP_URL to the address you use and restart it.`,
  },
  paceSays:
    "Connecting integrations is where I become useful. Read access lets me see what's actually shipping; write access lets me draft tickets, post updates, and unblock people without you context-switching.",
  paceSaysReadOnly:
    "Connecting integrations is where I become useful. Read access lets me see what's actually shipping.",
} as const;
