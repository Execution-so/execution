/**
 * Initiatives surface copy. Owned by the surface team - wording lives here
 * rather than buried in components so we can update vocabulary in one place.
 *
 * Vocabulary policy (see lib/copy/index.ts header):
 *   - Schema names are authoritative for UI labels: Initiatives, Key Results.
 *   - Pace voice is observational, never judgmental.
 *   - Marketing-style framing is allowed in the subtitle / empty states.
 */

export const initiativesCopy = {
  title: "Initiatives",
  subtitle:
    "Strategic initiatives across the organization. Pace flags drift before it bites.",
  /**
   * Header count line - composes "{total} initiatives · {drifting} drifting · {blocked} blocked".
   * Stays observational; no judgment, no exclamation.
   */
  countLine: (total: number, drifting: number, blocked: number) =>
    `${total} ${total === 1 ? "initiative" : "initiatives"} · ${drifting} drifting · ${blocked} blocked`,
  actions: {
    newInitiative: "New initiative",
    export: "Export",
    display: "Display",
  },
  status: {
    active: "Active",
    planned: "Planned",
    blocked: "Blocked",
    drifting: "Drifting",
    completed: "Completed",
    overdue: "Overdue",
  },
  /** Sub-copy under each summary card label, Pace voice, observational. */
  statusSubcopy: {
    active: "In flight right now",
    planned: "Starting soon",
    blocked: "Need a decision",
    drifting: "Pace flagged",
    completed: "Last 90 days",
  },
  filters: {
    all: "All",
  },
  /** Table column headers, mono uppercase per v2 spec. */
  columns: {
    name: "Name",
    target: "Target",
    status: "Status",
    progress: "Progress",
  },
  /** Placeholder for the search input. */
  searchPlaceholder: "Filter initiatives by name, owner, KR…",
  empty: {
    noInitiatives: {
      title: "No initiatives yet.",
      description:
        "Pace can suggest 3 starting initiatives from your KRs.",
      primaryCTA: { label: "Suggest with Pace" },
      secondaryCTA: { label: "New initiative" },
    },
    noMatch: {
      title: "Nothing matches that filter.",
      description:
        "Try a different status, or clear your search to see everything.",
    },
  },
  pacePrefill: "Suggest 3 starting initiatives based on my Key Results.",
} as const;
