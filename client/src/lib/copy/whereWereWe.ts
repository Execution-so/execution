/** Copy for Pace's where we left off card on /pace (spec where-were-we, section 3.1, exact). */
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const whereWereWeCopy = {
  eyebrow: "WHERE WE LEFT OFF",
  last: (ago: string, title: string | null) =>
    title ? `Our last conversation was ${ago}: "${title}".` : `Our last conversation was ${ago}.`,
  decisions: (total: number, titles: string[]) => {
    const more = total - titles.length;
    const verb = plural(total, "decision was", "decisions were");
    return `Since then, ${total} ${verb} logged: ${titles.join("; ")}${more > 0 ? `, and ${more} more` : ""}.`;
  },
  actionsRan: (n: number) => `${n} ${plural(n, "action", "actions")} Pace proposed in your conversations ran.`,
  actionsWaiting: (n: number) => `${n} ${plural(n, "still waits", "still wait")} for approval.`,
  seeActivity: "See Activity",
  memoriesSaved: (n: number) => `Pace saved ${n} new ${plural(n, "memory", "memories")}.`,
  memoriesWaiting: (n: number) => `${n} ${plural(n, "waits", "wait")} for your call.`,
  openMemory: "Open Memory",
  question: "Want to pick up where we left off?",
  resume: "Pick up that conversation",
  notNow: "Not now",
  turnOff: "Don't show this again",
  turnedOff: "Pace won't show this again. Reset hints in Settings brings it back.",
} as const;
