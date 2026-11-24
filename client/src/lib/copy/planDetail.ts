export const planDetailCopy = {
  breadcrumb: "Plans",
  back: "Back to plans",
  stats: {
    objectives: "Objectives",
    keyResults: "Key results",
    initiatives: "Initiatives",
    daysRemaining: "Days remaining",
    daysLeft: "Days left",
    overallProgress: "Overall progress",
    krsCompleted: "KRs completed",
  },
  forecast: {
    label: "AI forecast",
    onTrack: "On track for the period.",
    atRisk: (kr: number) => `${kr} ${kr === 1 ? "KR" : "KRs"} at risk.`,
    behind: (kr: number) => `${kr} ${kr === 1 ? "KR is" : "KRs are"} behind. Pace recommends a focus session.`,
    summary: (avg: number, total: number, slips: number) =>
      `${avg}% avg confidence across ${total} key result${total === 1 ? "" : "s"}. Pace expects ${slips} ${slips === 1 ? "KR" : "KRs"} to slip without intervention`,
  },
  sections: {
    planDetails: "Plan details",
    decisions: "Decisions",
    timeline: "Timeline",
    description: "Description",
    status: "Status",
    owners: "Owners",
  },
  rail: {
    askPace: "Ask Pace about this plan",
    askPacePrefill: (planName: string) =>
      `Tell me about plan "${planName}". What's on track, what's at risk, and what should we focus on this week?`,
    daysRemaining: (n: number) => `${n} days remaining`,
    dayProgress: (current: number, total: number) => `day ${current} / ${total}`,
  },
  empty: {
    noObjectives: {
      title: "This plan has no objectives yet.",
      description: "Pace can draft objectives from your plan description, or you can add them manually.",
      primaryCTA: { label: "Draft with Pace" },
      secondaryCTA: { label: "Add manually" },
    },
  },
  actions: {
    addObjective: "Add objective",
    edit: "Edit plan",
    archive: "Archive",
    delete: "Delete plan",
    expandAll: "Expand all",
    collapseAll: "Collapse all",
    share: "Share",
    addKeyResult: "Add Key Result",
  },
  views: {
    label: "View",
    list: "List",
    board: "Board",
    nested: "Nested",
  },
  board: {
    emptyColumn: "No Key Results with this status.",
    noOwner: "No owner",
  },
  nested: {
    caption: "The plan's Objectives, their Key Results, and their linked Initiatives.",
    columns: { name: "Name", type: "Type", status: "Status", progress: "Progress" },
    types: { objective: "Objective", keyResult: "Key Result", initiative: "Initiative" },
  },
} as const;
