import { z } from "zod";

const day = z.string().date();

// Keep standalone and bundled initiatives on the same calendar. Validate
// before starting a transaction, including the default for a future start.
export function initiativeDates(input: { startDate?: string; endDate?: string }, now = new Date()) {
  const startDate = input.startDate ?? now.toISOString().slice(0, 10);
  if (!day.safeParse(startDate).success) throw new Error("Use a valid YYYY-MM-DD start date.");
  const endDate = input.endDate ?? new Date(Date.parse(startDate) + 90 * 86400000).toISOString().slice(0, 10);
  if (!day.safeParse(endDate).success) throw new Error("Use a valid YYYY-MM-DD end date.");
  if (endDate < startDate) throw new Error("End date cannot be before start date.");
  return { startDate, endDate };
}
