import type { Initiative } from "@/hooks/use-api";

export * from "@shared/roadmap-lane-activity";

/** Helper exported for tests; returns the timestamp used for an initiative's "last touched" signal. */
export function initiativeTouchedAt(init: Initiative): string | null {
  return (init.updatedAt && init.updatedAt.length > 0
    ? init.updatedAt
    : init.createdAt) || null;
}
