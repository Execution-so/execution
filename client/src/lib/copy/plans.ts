export const plansCopy = {
  // Not rendered by the restyled page (spec 6.4's header is the data-backed
  // counts sentence, G12) - kept for copy.coverage.test.ts, same as
  // driftCopy.subtitle / roadmapCopy.subtitle after their own restyles.
  subtitle:
    "Your strategy in motion: every plan, objective and key result Pace is watching this quarter.",
  views: {
    list: "List",
    timeline: "Timeline",
  },
  actions: {
    createWithAI: "Draft with Pace",
    createWithAIPrefill: "Help me create a new plan",
    quickCreate: "Quick create",
  },
  filters: {
    searchPlaceholder: "Filter plans by name, KR, owner…",
    all: "All",
    active: "Active",
    draft: "Draft",
    atRisk: "At risk",
    archived: "Archived",
    allTeams: "All teams",
    insightFilter: "Insight",
    insightFilterClear: "Any insight",
    insights: {
      drifting: "Drifting",
      atRisk: "At risk",
      stale: "Stale",
      noCheckins: "Has zero check-ins",
    },
  },
  table: {
    headers: {
      plan: "Plan",
      progress: "Progress",
      timeline: "Timeline",
      status: "Status",
      owners: "Owners",
    },
  },
  empty: {
    noPlans: {
      title: "No plans yet. Draft one with Pace or create it by hand.",
    },
    filteredEmpty: "No plans match.",
    timelineComingSoon: {
      title: "Timeline view is on its way.",
      description:
        "A Gantt-style read of your Plans landing in a future Pace release. For now, try Roadmap for KR-level scheduling.",
    },
  },
  errors: {
    loadFailed: "Failed to load plans. Please try again.",
  },
} as const;
