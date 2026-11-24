export const strategyRoomsCopy = {
  header: {
    title: "Strategy Rooms",
    subtitle:
      "A room is a shared thread for your team, Pace included, where decisions get recorded together.",
  },
  /** Who is in a room, on its card. `onlyYou`: the viewer is the single member. */
  members: (count: number, onlyYou: boolean) =>
    onlyYou ? "Only you so far" : `${count} ${count === 1 ? "member" : "members"}`,
  empty: {
    noRooms: {
      title: "No strategy rooms yet",
      description:
        "Each room is a shared thread: your teammates and Pace in one conversation for planning, retros and prioritization, with every decision recorded together. A new room starts with you in it, and teammates join when you add them.",
      primaryCTA: { label: "Create a room", primary: true as const },
    },
    noFilterMatches: {
      title: "No rooms match this filter",
      description: "Try clearing the filter or switching to a different room type.",
    },
  },
} as const;
