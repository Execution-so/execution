/** Copy for /pace/activity, the agent action log (Pace voice, DESIGN.md 0.3 G12). */
export const activityCopy = {
  eyebrow: "PACE · AGENT ACTIVITY",
  headline: (total: number, pending: number) =>
    total === 0
      ? "Nothing proposed yet."
      : `${total} ${total === 1 ? "action" : "actions"}, ${pending} pending.`,
  subtitle: "Review and approve actions Pace has proposed or executed on your behalf.",
  filter: { label: "Status", all: "All statuses" },
  table: {
    headers: { type: "Type", summary: "Summary", status: "Status", proposed: "Proposed", executed: "Executed", by: "By", actions: "Actions" },
  },
  empty: {
    title: "Actions Pace proposes land here for your approval, from Jira issues to auto check-ins.",
    description: "Ask Pace to create issues, send a Slack message, or update a key result, and each one shows up here first.",
  },
  drawer: {
    eyebrow: "ACTION DETAIL",
    close: "Close",
    initiatedBy: "Initiated by",
    proposedAt: "Proposed",
    executedAt: "Executed",
    error: "Error",
    payload: "Payload",
    result: "Result",
    viewIn: (app: string) => `View in ${app}`,
  },
  controls: { approve: "Approve", reject: "Reject", approved: "Action approved", rejected: "Action rejected" },
} as const;
