/**
 * Shell-level surfaces (PaceInsightsPage, CommandPalette) share this copy
 * file because they're cross-surface AppLayout features rather than
 * belonging to any one page (Plans / Drift / Initiatives etc).
 *
 * Kept Pace-voiced ("things I'd surface to you in passing") rather than
 * feature-spec voice.
 */

export const shellCopy = {
  paceInsights: {
    title: "Pace insights",
    subtitle: "Things I'd surface to you in passing.",
    emptyTitle: "No fresh insights",
    emptyDescription:
      "I'll surface stale OKRs, blocked initiatives, and other signals here as I notice them.",
  },
  commandPalette: {
    placeholder: "Type a command or search...",
    emptyText: "No commands found.",
    groups: {
      navigation: "NAVIGATION",
      pace: "PACE",
      initiatives: "INITIATIVES",
      plans: "PLANS",
      teams: "TEAMS",
    },
    actions: {
      openChat: "Open Pace chat",
      viewInsights: "View insights feed",
    },
  },
} as const;
