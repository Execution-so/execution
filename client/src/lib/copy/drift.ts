export const driftCopy = {
  title: "Drift Radar",
  subtitle:
    "Compare progress, check-ins and linked work to see where delivery is slipping.",
  guideLink: "Learn how it works",
  recompute: "Recompute now",
  tabs: {
    findings: "Findings",
    velocityBlockers: "Velocity blockers",
    signalLog: "Signal log",
  },
  signals: {
    goal: { label: "Schedule", description: "Progress against dates and blockers" },
    execution: { label: "Check-ins", description: "Delay against each Key Result's cadence" },
    momentum: { label: "Slowdown", description: "Change across two 14-day windows" },
    ownerEngagement: { label: "Inactivity", description: "Time since the last work update" },
    focus: { label: "Focus", description: "Workspace attention in Pace" },
  },
  finding: {
    paceSaysFallback: "Reviewing this would take roughly 5 minutes.",
    actions: {
      resolve: "Resolve",
      snooze: "Snooze 7d",
      accept: "Accept drift",
    },
    score: "Drift score",
  },
  empty: {
    noFindings: {
      title: "No drift detected this week. Pace is watching.",
      description:
        "Pace runs across five signals every 15 minutes. The first finding will land here when reality starts pulling away from strategy.",
      primaryCTA: { label: "Recompute now" },
      secondaryCTA: { label: "How does this work?", href: "/drift-radar/guide" },
    },
  },
} as const;

export type SignalKey = keyof typeof driftCopy.signals;
export const signalKeys = Object.keys(driftCopy.signals) as SignalKey[];
