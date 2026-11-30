export const commitMappingsCopy = {
  header: {
    // The nav label and the page title, once "Commit Mappings".
    title: "Pull Requests",
    subtitle:
      "Pull requests under the Key Results they serve, and Pace's read on which GitHub repos belong to which initiatives.",
  },
  empty: {
    notInstalled: {
      title: "Connect GitHub to start mapping commits",
      description:
        "Pace proposes mappings as you connect repos and ship commits. Once there's enough signal (repo names, commit subjects, branch patterns), suggestions show up here for your one-tap accept.",
      primaryCTA: {
        label: "Connect GitHub",
        primary: true as const,
        href: "/integrations",
      },
    },
    installedNoMappings: {
      title: "No new mappings to review",
      description:
        "GitHub is connected. Pace watches for new commits and proposes mappings as patterns emerge. Hit Recompute mappings above to scan now, or open an initiative to map a repo manually.",
    },
  },
  // The second half of the page: which repository belongs to which initiative.
  mappingsHeading: "Repository mappings",
  recompute: "Recompute mappings",
  paceSays:
    "I cluster commits by initiative once I see the patterns. Accepting a mapping teaches me your repo conventions; rejecting one tells me to back off. Either way, your next round gets better.",
  // Pull requests by Key Result. The functions below are invisible to the copy
  // guard (it walks string leaves only), so keep dashes out of them by hand.
  pullRequests: {
    // The page is titled "Pull Requests", so its first section says how they are grouped.
    heading: "By Key Result",
    window: (days: number) => `Merged or active in the last ${days} days.`,
    count: (shown: number, total: number) =>
      shown < total
        ? `Showing the newest ${shown} of ${total}.`
        : total === 1
          ? "1 pull request."
          : `${total} pull requests.`,
    refresh: "Refresh",
    refreshing: "Reading GitHub",
    syncFailed: "GitHub could not be read just now. This is the list as it was last stored.",
    loadFailed: "Pull requests could not be loaded. Reload the page to try again.",
    empty: (days: number) =>
      `Pull requests your team opened or merged in the last ${days} days show up here, ready to place under a Key Result. None yet from the repositories this installation can see.`,
    noKeyResults: {
      text: "Key Results from a live plan show up here as places to sort pull requests into.",
      link: "Open Plans",
      href: "/plans",
    },
    groups: {
      new: "New",
      newHint: "Not placed yet",
      none: "Not tied to a Key Result",
    },
    state: { open: "Open", merged: "Merged" },
    select: {
      label: "Key Result",
      choose: "Choose a Key Result",
      none: "Not tied to a Key Result",
    },
    proposed: "Proposed",
    askPace: "Ask Pace to sort",
    askingPace: "Pace is reading",
    noAiKey:
      "Pace can propose where new pull requests belong once this server has an AI key. Sorting by hand works without one.",
    preview: {
      eyebrow: "Pace says",
      text: (placed: number, asked: number, unread: number) =>
        `I would place ${placed} of ${asked} new pull requests where you see them marked. Nothing is saved until you save it.` +
        (unread > 0 ? ` I read ${asked} at a time, so ${unread} more are still unread. Ask again after you save.` : ""),
      save: "Save",
      discard: "Discard",
    },
    nothingProposed: (asked: number) =>
      asked === 0
        ? "Every pull request here is already placed."
        : `I found no clear match for the ${asked} new pull requests, so I left them where they are.`,
    saved: (count: number) => (count === 1 ? "Pull request placed." : `${count} pull requests placed.`),
    saveFailed: "That did not save. Try again.",
    askFailed: "Pace could not sort these just now. Try again in a minute.",
    // The share link: this list, frozen, for someone outside the workspace.
    share: {
      open: "Share",
      title: "Share this report",
      text: (days: number) =>
        `Anyone with the link can read pull requests by Key Result as they stand right now, without signing in. It is a snapshot, so later changes do not reach it. The link stops working after ${days} days, and it can be revoked sooner.`,
      shows:
        "The report shows Key Result titles, plan names, and pull request titles and numbers. It leaves out authors and branches.",
      create: "Create link",
      creating: "Creating",
      linkLabel: "Share link",
      once: "Copy it now. It is shown this once and cannot be read back later.",
      copy: "Copy link",
      copied: "Link copied",
      copyFailed: "That did not copy. Select the link and copy it by hand.",
      failed: "The link could not be made. Try again?",
      limit: (max: number) => `This workspace holds ${max} share links, the most it can at once. Revoke one to make another.`,
      liveHeading: "Live links",
      none: "No live links.",
      row: (by: string, made: string, ends: string) => `${by}, ${made}. Ends ${ends}.`,
      revoke: "Revoke",
      revokeLabel: (by: string, made: string) => `Revoke the link ${by} made on ${made}`,
      revokeFailed: "That link could not be revoked. Try again?",
      listFailed: "The live links could not be loaded.",
    },
  },
  // /shared-report: what a share link opens, read with no sign in. The reader
  // may never have seen the app, so nothing here assumes they have.
  sharedReport: {
    eyebrow: "Shared report",
    title: (workspace: string) => (workspace ? `Pull requests by Key Result at ${workspace}` : "Pull requests by Key Result"),
    loading: "Opening the report",
    gone: {
      title: "This link does not open a report",
      text: "It may have expired or been revoked, or part of the address may be missing. The person who sent it can make a new one.",
    },
    failed: "The report could not be loaded. Reload the page to try again.",
    shared: (by: string, on: string, days: number) =>
      `Shared by ${by} on ${on}. A snapshot of the ${days} days before that date. It does not update.`,
    summary: (linked: number, shown: number) =>
      shown === 0
        ? "No pull request was merged or active in this period."
        : `${linked} of ${shown === 1 ? "1 pull request sits" : `${shown} pull requests sit`} under a Key Result. ${shown - linked} under none.`,
    newest: (shown: number, total: number) => `The newest ${shown} of ${total} pull requests are listed.`,
    quiet: (count: number) =>
      count === 1
        ? "1 Key Result has no pull request in this period."
        : `${count} Key Results have no pull request in this period.`,
    none: "Under no Key Result",
    noneHint: "Not tied to a Key Result, or not placed yet",
    noPullRequests: "No pull request in this period.",
    state: { open: "Open", merged: "Merged" },
    status: {
      not_started: "Not started",
      on_track: "On track",
      at_risk: "At risk",
      behind: "Behind",
      achieved: "Achieved",
    },
    expires: (on: string) => `This link stops working on ${on}.`,
    madeWith: "Made with",
  },
} as const;
