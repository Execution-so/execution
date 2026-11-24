export const krDetailCopy = {
  sections: {
    chart: "Progress against pace",
    timeline: "Timeline",
    relations: "Relationships",
    initiatives: "Initiatives",
    askPace: "Ask Pace",
    prediction: "Prediction",
    details: "Details",
    checkins: "Check-ins",
    linkedWork: "Linked work",
  },
  chart: {
    actual: "Actual",
    target: "Target trajectory",
    baseline: "Baseline",
    forecast: "Pace forecast",
    targetLabel: (target: string) => `TARGET ${target}`,
  },
  footer: {
    baseline: "Baseline",
    current: "Current",
    target: "Target",
    workProgress: "Work progress",
    workProgressCaption:
      "The weighted average of the progress of this Key Result's initiatives. It does not change the Key Result's own progress.",
  },
  rail: {
    askPaceTitle: "What's the latest?",
    askPaceBody: "Let Pace review your progress and write a check-in.",
    // A null current or baseline is one nobody measured: say so, never 0.
    askPacePrefill: (title: string, current: string | null, baseline: string | null, target: string, unit: string) => {
      const v = (x: string | null) => (x == null ? "not measured yet" : `${x} ${unit}`);
      return `Generate a check-in for my Key Result: "${title}". Current value: ${v(current)}, Baseline: ${v(baseline)}, Target: ${target} ${unit}. Please review the progress and propose a check-in update.`;
    },
    parentObjective: "Parent objective",
    achievementProbability: "Achievement probability",
  },
  details: {
    status: "Status",
    weight: "Weight",
    frequency: "Frequency",
    checkins: "Check-ins",
    owner: "Owner",
    nextDue: "Next due",
  },
  actions: {
    edit: "Edit",
    createCheckin: "Log a check-in",
    saveCheckin: "Save check-in",
    generateCheckin: "Generate check-in",
    generateCheckinPrefill: "Generate a check-in for this KR from recent activity.",
  },
  empty: {
    // A Key Result nobody has measured yet: its first check-in sets the baseline.
    noBaseline: "No baseline yet",
    notMeasured: "Not measured yet",
    noBaselineCheckinTitle: "Where does this stand today? Your first check-in sets the baseline.",
    firstCheckinSetsBaseline: "This first check-in sets the baseline.",
    noCheckins: {
      title: "No check-ins yet. Log the first one.",
      description: "Let Pace generate the first one from your progress, or log one manually.",
      primaryCTA: { label: "Generate with Pace" },
      secondaryCTA: { label: "Log manually" },
    },
    /** Task 19 (screenshot pass): the Check-ins list card was rendering as a
     *  bare sliver with zero check-ins - no fallback line inside the card,
     *  unlike the Linked work section right below it ("Nothing linked yet.").
     *  Distinct wording from `noCheckins.title` above (the chart's empty
     *  state already says "Log the first one" right above this card). */
    noCheckinsLogged: "Nothing logged yet.",
    /** Linked work with no initiatives: what the list holds once it fills. */
    noLinkedWork:
      "Initiatives linked to this Key Result show here with their status and dates. Nothing is linked yet.",
  },
} as const;
