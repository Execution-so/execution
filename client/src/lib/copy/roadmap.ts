export const roadmapCopy = {
  title: "Roadmap",
  subtitle:
    "The work in flight, swim-laned by Key Result. Bars are initiatives; diamonds are plan finish lines.",
  views: {
    week: "Week",
    month: "Month",
    quarter: "Quarter",
    year: "Year",
  },
  actions: {
    filters: "Filters",
    share: "Share",
  },
  tip: {
    drag: "Drag to reschedule",
    rightClick: "Right-click to link dependencies",
  },
  presence: (count: number) =>
    count <= 0
      ? "Live · 1 collaborator online"
      : `Live · ${count} ${count === 1 ? "collaborator" : "collaborators"} online`,
  bars: {
    drift: "DRIFT",
    blocked: "Blocked",
    inProgress: "Active",
    notStarted: "Planned",
  },
  // Keyboard editing on a bar: menu entry and the aria-live announcements.
  keyboard: {
    addDependency: "Add a dependency",
    moved: (start: string, end: string) => `Moved to ${start} to ${end}`,
    resized: (start: string, end: string) => `Resized to ${start} to ${end}`,
    pickDependency: (title: string) =>
      `Choose the initiative ${title} depends on and press Enter. Escape cancels.`,
    linked: (title: string, dependsOn: string) => `${title} now depends on ${dependsOn}`,
    self: "An initiative cannot depend on itself. Choose another one, or press Escape.",
    refused: (title: string, dependsOn: string) =>
      `${title} cannot depend on ${dependsOn}: they are already linked, or it would make a loop.`,
    cancelled: "Dependency cancelled",
  },
  inactive: {
    show: (count: number) =>
      `Show ${count} inactive ${count === 1 ? "lane" : "lanes"}`,
    hide: (count: number) =>
      `Hide ${count} inactive ${count === 1 ? "lane" : "lanes"}`,
    label: "No activity in 30 days",
  },
  empty: {
    noInitiatives: {
      title: "Nothing scheduled.",
      description: "Add an initiative or pull one from a plan.",
      primaryCTA: { label: "Add initiative" },
    },
    // Every lane folded (no initiative touched in 30 days): the board would
    // otherwise show "Nothing scheduled" with no way to unfold them.
    allInactive: {
      title: "Nothing here has moved in 30 days.",
      description: "Every lane is folded. Show them to see the full roadmap.",
    },
    noFilterMatches: {
      title: "No initiatives match those filters.",
      description:
        "Loosen the status filter, or clear it to see the full roadmap.",
      primaryCTA: { label: "Clear filters" },
    },
  },
} as const;
