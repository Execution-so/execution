export const strategyGraphCopy = {
  header: {
    title: "Strategy Graph",
    subtitle:
      "A running log of every plan, key result, check-in and initiative change, plus the patterns Pace finds across them: repeat blockers, drifting teams, quiet objectives.",
  },
  empty: {
    noPatterns: {
      title: "Pace hasn't spotted any patterns yet",
      description:
        "Patterns appear once you've logged a few weeks of activity. Keep checking in on KRs and shipping initiatives. Pace will surface trends as they emerge.",
    },
    noEvents: {
      title: "No strategy events yet",
      description:
        "Every plan, KR, check-in, and initiative update is logged here as it happens. As your team starts moving, this timeline will fill up.",
    },
  },
  paceSays:
    "Patterns are where I add the most value: the same blocker showing up three weeks running, velocity drifting on a specific team, an objective that's been quiet for ten days. Skim the patterns first, then drop into the events for the why.",
} as const;
