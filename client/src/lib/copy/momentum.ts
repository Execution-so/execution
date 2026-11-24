/** "Design team", "Design and Growth teams", "Design, Growth and Ops teams". */
const teamList = (names: string[]) =>
  names.length === 1
    ? `${names[0]} team`
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} teams`;

export const momentumCopy = {
  title: "Momentum",
  /** The welcome card for someone who joined a workspace somebody else made. Values come from rows. */
  joined: {
    stamp: "PACE · WELCOME",
    heading: (workspace: string, firstName: string) => `Welcome to ${workspace}, ${firstName}.`,
    addedBy: (inviter: string, teams: string[]) => `${inviter} added you to the ${teamList(teams)}.`,
    onTeams: (teams: string[]) => `You're on the ${teamList(teams)}.`,
    ownsOne: "You own one Key Result here. It moves when you check in. Want to start there?",
    ownsMany: (n: number) =>
      `You own ${n} Key Results here. Each one moves when you check in. Want to start with the first?`,
    ownsNone:
      "Plans here roll up to Momentum below. Ask me what's moving this week, or open Plans to find the Key Results your work touches.",
    row: (planName: string, status: string) => `${planName} · ${status}`,
    more: (k: number) => `And ${k} more in Plans.`,
    openPlan: (planName: string) => `Open ${planName}`,
    openPlans: "Open Plans",
    notNow: "Not now",
  },
  subtitle: "Your command center for outcome health and team execution.",
  /** Above the dashboard after "Skip for now" on the setup checklist. */
  setup: {
    skipped: (done: number, total: number) => `${done} of ${total} setup steps done.`,
    resume: "Back to setup",
  },
  attention: {
    sectionLabel: "Needs your attention",
  },
  quarterHealth: {
    sectionLabel: "Quarter health",
    todayMarker: (dayN: number) => `Today · day ${dayN}`,
  },
  paceInsights: {
    cardTitle: "Pace insights",
    empty: "Pace is settling in. The first scan completes in ~60 seconds.",
  },
  teamMomentum: {
    cardTitle: "Team momentum",
    range: "last 7d",
    empty:
      "Teams you create show their weekly momentum here. Set up your first team on the Team page.",
    cta: "Open Team dashboard",
  },
  drift: {
    cardTitle: "Top drift findings",
    empty: "No drift detected this week. Pace is watching.",
    viewAll: "View all in Drift Radar",
  },
  decisions: {
    cardTitle: "Recent decisions",
    empty: "Decisions you log here become a searchable timeline.",
  },
  sinceLastVisit: {
    /** Compose copy from event-type counts. */
    composeBody: (parts: string[], relativeDate: string, clamped: boolean) => {
      const lead = clamped ? "Last 30 days" : `Since ${relativeDate}`;
      return `${lead}: ${parts.join(", ")}. Want a 60-second recap?`;
    },
    cta: "Show me",
    paceCtaPrefill: "Summarize what changed since I was last here.",
  },
  empty: {
    firstTime: {
      title: "Pace is settling in.",
      description: "The first scan completes in ~60 seconds. Cards will populate as data arrives.",
    },
  },
  /** F3 "Ready for your call" (design review 19A, exact copy). */
  overnight: {
    heading: (n: number) => `READY FOR YOUR CALL · ${n}`,
    eyebrow: "PACE NOTICED OVERNIGHT",
    discuss: "Discuss with Pace",
    dismiss: "Dismiss",
    footer: "From yesterday's data. Cards expire after 48 hours.",
    prefill: (observation: string) => `Pace noticed overnight: ${observation} What's behind this?`,
    checkinLogged: (krTitle: string) => `Check-in logged on ${krTitle}.`,
    open: "Open",
    checkinFailed: (reason: string) => `Couldn't log the check-in: ${reason}`,
    dismissFailed: (reason: string) => `Couldn't dismiss the card: ${reason}`,
    dismissed: "Dismissed. Pace won't raise this again for 7 days.",
    undo: "Undo",
    restoreFailed: (reason: string) => `Couldn't bring the card back: ${reason}`,
    announce: {
      checkinLogged: "Check-in logged.",
      dismissed: "Dismissed. Undo available.",
    },
    stamps: {
      drift: "DRIFT",
      behind: "BEHIND",
      at_risk: "AT RISK",
      conflict: "CONFLICT",
      blocked: "BLOCKED",
      stale: "STALE",
    },
  },
} as const;
