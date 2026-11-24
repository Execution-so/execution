import { z } from "zod";

export const limitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export interface ListResponse<T> {
  items: T[];
  count: number;
}

/**
 * Load all items, then optionally slice to `limit` for the response.
 * `count` always reflects the total before slicing.
 */
export function paginateAndCount<T>(all: T[], limit?: number): ListResponse<T> {
  return {
    items: typeof limit === "number" ? all.slice(0, limit) : all,
    count: all.length,
  };
}
