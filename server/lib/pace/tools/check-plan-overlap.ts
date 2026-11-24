export interface PlanSummary {
  id: string;
  name: string;
  teamId: string;
  timePeriodStart: string;
  timePeriodEnd: string;
  /** Patch #17 (2026-05-08): only "in-flight" statuses count as overlap. */
  status?: string;
}

export interface FindOverlappingPlansInput {
  plans: PlanSummary[];
  teamId: string;
  startDate: string;
  endDate: string;
}

// Patch #17: matches the SQL filter in Task 10. Must be kept in sync.
const IN_FLIGHT_STATUSES = new Set(["active", "on_track", "at_risk"]);

export function findOverlappingPlansPure(input: FindOverlappingPlansInput): PlanSummary[] {
  return input.plans.filter((p) => {
    if (p.teamId !== input.teamId) return false;
    // If status is undefined (legacy data shape from older tests), include — the
    // SQL filter at Task 10 enforces it on the actual DB query.
    if (p.status !== undefined && !IN_FLIGHT_STATUSES.has(p.status)) return false;
    return p.timePeriodStart <= input.endDate && p.timePeriodEnd >= input.startDate;
  });
}

import { db } from "../../../db";
import { plans } from "@shared/schema";
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import type { PaceTool } from "./types";

export interface CheckPlanOverlapInput {
  teamId: string;
  startDate: string;
  endDate: string;
}

export interface CheckPlanOverlapOutput {
  overlapping: Array<{
    id: string;
    name: string;
    timePeriodStart: string;
    timePeriodEnd: string;
  }>;
}

export const checkPlanOverlapTool: PaceTool<CheckPlanOverlapInput, CheckPlanOverlapOutput> = {
  name: "check_plan_overlap",
  description:
    "Check whether a proposed plan overlaps with existing active plans on the same team in the given date window. " +
    "Call BEFORE create_okr when the user has not specified an explicit target plan. Use the result to warn the user " +
    "about existing plans they might want to extend instead of creating a new parallel plan.",
  inputSchema: {
    type: "object",
    properties: {
      teamId: { type: "string", description: "Team UUID. Use the Company default team UUID if no specific team was named." },
      startDate: { type: "string", description: "Proposed plan start date, ISO YYYY-MM-DD." },
      endDate: { type: "string", description: "Proposed plan end date, ISO YYYY-MM-DD." },
    },
    required: ["teamId", "startDate", "endDate"],
  },
  parallelSafe: true, // read-only
  handler: async (input, ctx) => {
    // SQL-level filter (per eng review P1): push team + date predicates to the DB
    // to avoid loading every workspace plan into memory.
    // Overlap predicate: plan.start <= input.end AND plan.end >= input.start
    // Patch #17 (2026-05-08, Codex MEDIUM): filter by status to match the
    // tool description's "active plans" promise. Without this, archived/
    // completed/draft plans bias OKR creation by appearing as "overlap" hits.
    const rows = await db
      .select({
        id: plans.id,
        name: plans.name,
        timePeriodStart: plans.timePeriodStart,
        timePeriodEnd: plans.timePeriodEnd,
      })
      .from(plans)
      .where(
        and(
          eq(plans.workspaceId, ctx.workspaceId),
          eq(plans.teamId, input.teamId),
          isNotNull(plans.timePeriodStart),
          isNotNull(plans.timePeriodEnd),
          lte(plans.timePeriodStart, input.endDate),
          gte(plans.timePeriodEnd, input.startDate),
          // Patch #17: only consider plans the user is actively running.
          // Excludes 'draft' (not yet started), 'completed' (done — historic),
          // 'archived' (intentionally hidden). Includes the 3 "in flight"
          // statuses: active, on_track, at_risk.
          inArray(plans.status, ["active", "on_track", "at_risk"]),
        ),
      );

    return {
      overlapping: rows
        .filter((r): r is typeof r & { timePeriodStart: string; timePeriodEnd: string } =>
          r.timePeriodStart !== null && r.timePeriodEnd !== null,
        )
        .map((r) => ({
          id: r.id,
          name: r.name,
          timePeriodStart: r.timePeriodStart,
          timePeriodEnd: r.timePeriodEnd,
        })),
    };
  },
};
