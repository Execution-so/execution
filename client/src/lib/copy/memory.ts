/** Copy for /pace/memory, "What Pace knows" (F5 spec section 9 Copy table, exact). */
export const memoryCopy = {
  headline: (n: number) => `Pace remembers ${n} ${n === 1 ? "thing" : "things"} about this workspace.`,
  headlineWaiting: (p: number) => ` ${p} ${p === 1 ? "waits" : "wait"} for your call.`,
  headlineEmpty: "Pace hasn't saved anything yet.",
  /** Which mode the workspace is in: no nightly cycle, nightly with review, nightly without review. */
  explainer: {
    chatOnly:
      "Pace saves what it learns in your conversations here. Owners and admins can edit or remove shared memories; memories about you are yours to change.",
    review:
      "Each night Pace proposes what it noticed. Nothing it proposes becomes memory until a person confirms it: an owner or admin for shared memories, you for memories about you.",
    autoPromote:
      "Each night Pace saves what it noticed about the workspace, its teams and its work without waiting for review, because an owner or admin turned that on. Memories about one person, and any that would replace a saved memory, still wait for a person to confirm.",
  },
  autoPromote: {
    label: "Save overnight memories without review",
    caption:
      "Starts with the next nightly run. Memories about one person, and any that would replace a saved memory, still wait here. Proposals already waiting stay until someone confirms or turns them down.",
    on: "Pace will save its overnight memories without review.",
    off: "Pace's overnight memories will wait for review again.",
  },
  empty: "As you work with Pace, what it learns about how this workspace runs shows up here, and you decide what it keeps.",
  queue: {
    heading: (n: number) => `WAITING FOR YOUR CALL · ${n}`,
    eyebrow: "PACE NOTICED OVERNIGHT",
    showMore: (k: number) => `Show ${k} more`,
    footer:
      "Proposals expire after 30 days unreviewed. Turned-down proposals are erased and Pace won't propose the same words again.",
  },
  groups: {
    workspace_teams: "WORKSPACE AND TEAMS",
    work: "INITIATIVES AND KEY RESULTS",
    you: "ABOUT YOU",
  },
  showMore: "Show more",
  origin: {
    noted_in_chat: "Noted in chat",
    proposed_overnight: "Proposed overnight",
    you_wrote_this: "You wrote this",
    saved_overnight: "Saved overnight without review",
  },
  saved: (date: string) => `Saved ${date}`,
  lastUsed: (date: string) => `Last used ${date}`,
  expires: (d: number) => `Expires in ${d} days`,
  basedOn: "Based on: ",
  replaces: (text: string) => `Replaces: ${text}`,
  actions: {
    confirm: "Confirm",
    edit: "Edit",
    turnDown: "Turn down",
    remove: "Remove",
    discuss: "Discuss with Pace",
    archive: "Archive",
  },
  /** 11A: the subject travels in the accessible name. */
  actionLabel: (verb: string, text: string) => `${verb}: ${text.slice(0, 60)}`,
  loadError: "Couldn't load this. Reload to try again.",
  toasts: {
    confirmed: "Confirmed.",
    saved: "Saved.",
    turnedDown: "Turned down.",
    deleted: "Deleted.",
    forgotten: "Pace won't remember this.",
    archived: "Archived.",
    gone: "Someone already handled this.",
    replacedGone: "Confirmed. The memory it was replacing is already gone.",
  },
  /** 4A failure line, inline under the row. */
  failed: (verb: string, reason: string) => `Couldn't ${verb}: ${reason}`,
  verbs: {
    confirm: "confirm",
    save: "save",
    turnDown: "turn this down",
    delete: "delete",
    forget: "erase this",
    archive: "archive",
    saveSetting: "save this setting",
  },
  edit: {
    memoryLabel: "Memory",
    kindLabel: "Kind",
    kinds: { fact: "Fact", observation: "Observation", decision: "Decision", preference: "Preference" },
    scopeLabel: "Applies to",
    scopeWorkspace: "The whole workspace",
    scopeUser: "Only you",
    valueLabel: "Value",
    save: "Save",
    saveAndConfirm: "Save and confirm",
    cancel: "Cancel",
    counter: (n: number) => `${n} / 2000`,
  },
  removeDialog: {
    title: "Remove this memory?",
    delete: "Delete",
    deleteCaption: "Pace may learn this again",
    never: "Never remember this",
    neverCaption: "Pace erases it and won't save the same words again",
    cancel: "Cancel",
  },
  /** 6A, eng D4: seeded in /pace from ?aboutMemory=<id>, never sent. Trailing space on purpose. */
  discussPrefill: (text: string) => `This memory looks wrong: "${text}" `,
  tools: {
    heading: "WHAT PACE LEARNED ABOUT YOUR TOOLS",
    empty: "Pace notes how your tools are set up as it works with them.",
    source: {
      oauth_probe: "Found when connecting",
      pace_learned: "Learned in chat",
      user_taught: "Set by you",
    },
  },
  nav: {
    waiting: (n: number) => `Memory, ${n} waiting for your call`,
  },
} as const;
