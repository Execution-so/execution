/** Copy for /pace/watches (Pace voice). Kept out of copy/index: the page is paid code (edition/paid-paths.txt). */
export const watchesCopy = {
  eyebrow: "PACE · WATCHES",
  headline: (total: number) => (total === 0 ? "Nothing watched yet." : `${total} ${total === 1 ? "watch" : "watches"}.`),
  subtitle: "Pace checks these every 15 minutes between conversations and tells you when something slips.",
  empty: {
    title: "Watches you set up with Pace keep an eye on Key Results and initiatives between conversations, and tell you when something slips.",
    description: "Ask Pace to watch a Key Result to start, for example: watch Grow ARR and tell me if it goes 14 days without a check-in.",
  },
  headers: { watch: "Watch", status: "Status", lastFired: "Last fired", by: "Set up by", actions: "Actions" },
  status: { active: "Active", paused: "Paused" },
  firingNow: (n: number) => (n === 1 ? "1 item fired, waiting to clear" : `${n} items fired, waiting to clear`),
  withDm: "Drafts a Slack DM to the owner",
  never: "Not yet",
  controls: {
    pause: "Pause",
    resume: "Resume",
    delete: "Delete",
    paused: "Watch paused",
    resumed: "Watch resumed",
    deleted: "Watch deleted",
    failed: "That did not go through. Try again.",
  },
  confirm: {
    title: "Delete this watch?",
    body: (name: string) => `${name}. Pace stops checking it. To watch it again, ask Pace.`,
    cancel: "Keep it",
    confirm: "Delete",
  },
  error: "The watches did not load. Refresh to try again.",
} as const;
