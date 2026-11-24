export const initiativeDetailCopy = {
  sections: {
    kr: "KR ALIGNMENT",
    linkedWork: "LINKED WORK",
    people: "PEOPLE",
    settings: "SETTINGS",
    activity: "ACTIVITY",
    blocker: "BLOCKER",
  },
  empty: {
    paceSays: null, // hidden, no copy
    commentsPlaceholder:
      "Be the first to weigh in. Comments here ping the assignees and the owner.",
    agentActions: null, // hidden, no copy
    linkedWork:
      "No external links yet. Connect Linear, Jira, or GitHub to auto-track work.",
    assignees:
      "No assignees yet. The owner is the only person watching this.",
    krLink: "No KR linked yet.",
  },
  blocker: {
    label: "Why is this blocked?",
    placeholder: "What's stopping progress? Mention a blocker or @-mention someone who can help.",
    maxLength: 280,
  },
  toasts: {
    statusActive: "Status set to Active",
    statusBlocked: "Status set to Blocked",
    statusCompleted: "Status set to Completed",
    statusUpdateFailed: "Couldn't update status. [Retry]",
    krChanged: (title: string) => `Linked to KR: ${title}`,
    assigneeAdded: (name: string) => `Added ${name} as assignee`,
    ownerChanged: (name: string) => `Owner changed to ${name}`,
    actionApproved: (label: string) => `Approved. ${label} queued.`,
  },
} as const;
