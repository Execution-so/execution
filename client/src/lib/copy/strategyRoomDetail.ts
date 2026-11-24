export const strategyRoomDetailCopy = {
  empty: {
    noMessages: {
      title: "Pace is ready when you are",
      description:
        "Kick the room off with a question or a context dump. Pace will pick up from there.",
    },
    noDecisions: {
      title: "No decisions logged yet",
      description:
        "Decisions get captured as they happen. Keep going. Pace will prompt to log them.",
    },
  },
  participants: {
    add: "Add a teammate",
    onlyYou:
      "Only you so far. Teammates you add see this thread, what Pace says in it and the decisions recorded here.",
  },
  paceSays:
    "I'll keep this conversation focused on the room's purpose: drift, refocus, recap when needed. Tag me with @pace if you want me to summarize, log a decision, or pull stats.",
} as const;
