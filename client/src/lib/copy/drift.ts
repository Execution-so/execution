export const driftCopy = {
  title: "Drift Radar",
  subtitle:
    "The early-warning layer that keeps the loop closed. Pace reads your initiatives against five signals and shows which ones are drifting from their Key Results.",
  guideLink: "Learn how it works",
  recompute: "Recompute now",
  tabs: {
    findings: "Findings",
    velocityBlockers: "Velocity blockers",
    signalLog: "Signal log",
  },
  signals: {
    sectionLabel: "Signal coverage",
    target: { label: "Target drift", description: "KR target vs. actual trajectory" },
    commit: { label: "Commit drift", description: "GitHub activity vs. expected pace" },
    krLink: { label: "KR link drift", description: "Initiatives drifting from their parent KR" },
    owner: { label: "Owner engagement", description: "Owner check-in cadence and responsiveness" },
    rhythm: { label: "Rhythm drift", description: "Sync cadence and decision velocity" },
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
