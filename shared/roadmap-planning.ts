import { z } from "zod";

const optionalId = z.string().uuid().optional();
const title = z.string().trim().min(2).max(255);
const reason = z.string().trim().max(2000);
export const horizons = ["Now", "Next", "Later"] as const;
const horizon = z.enum(horizons);
const proposal = z.object({
  kind: z.literal("idea"),
  title,
  reason,
  horizon,
  keyResultId: optionalId,
});
const milestone = z.object({
  kind: z.literal("milestone"),
  title,
  reason,
  date: z.string().date(),
});
export const entry = z.discriminatedUnion("kind", [proposal.strict(), milestone.strict()]);
export type Entry = z.infer<typeof entry>;
export type PlanningItem = Entry & { id: string; initiativeId?: string };
export type PlanningBoard = { revision: number; items: PlanningItem[] };
const id = z.string().uuid();
export const planningAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), item: entry }),
  z.object({ action: z.literal("edit"), id, item: entry }),
  z.object({ action: z.literal("remove"), id }),
  z.object({ action: z.literal("move"), id, horizon, rank: z.number().int().positive() }),
  z.object({
    action: z.literal("schedule"),
    id,
    keyResultId: id,
    teamId: optionalId,
    startDate: z.string().date(),
    endDate: z.string().date(),
  }),
  z.object({ action: z.literal("rank"), initiativeId: id, reason, horizon }),
]);
export type PlanningAction = z.infer<typeof planningAction>;

// Rank is relative to the destination column. The array is stored in one versioned write.
export function moveItem(items: PlanningItem[], item: PlanningItem, target: (typeof horizons)[number], rank: number) {
  if (item.kind !== "idea") throw new Error("Only proposals have a rank");
  const next = items.filter((i) => i.id !== item.id);
  const column = next.filter((i) => i.kind === "idea" && i.horizon === target);
  const before = column[rank - 1];
  next.splice(before ? next.indexOf(before) : next.length, 0, { ...item, horizon: target });
  return next;
}

export const personalFilters = z
  .object({
    search: z.string().trim().max(150).optional(),
    mine: z.boolean().optional(),
    blocked: z.boolean().optional(),
    dependencies: z.boolean().optional(),
    owner: optionalId,
    assignee: optionalId,
    objective: optionalId,
    keyResult: optionalId,
    from: z.string().date().optional(),
    to: z.string().date().optional(),
  })
  .strict()
  .refine((f) => !f.from || !f.to || f.from <= f.to);
export type PersonalFilters = z.infer<typeof personalFilters>;
export type PersonalView = { id: string; name: string; filters: PersonalFilters; roadmapId: string };
