import { z } from "zod";
import { initiativeStatusEnum } from "./schema";

export const ROADMAP_GROUP_BY = ["key_result", "objective", "plan", "team", "owner", "status", "none"] as const;
export type RoadmapGroupBy = (typeof ROADMAP_GROUP_BY)[number];

export const BUILT_IN_ROADMAP_NAME = "All initiatives";
export const ROADMAP_NAME_MAX = 120;

const ids = z.array(z.string().max(36)).max(200);

export const roadmapConfigSchema = z.object({
  groupBy: z.enum(ROADMAP_GROUP_BY).default("key_result"),
  filters: z
    .object({
      statuses: z.array(z.enum(initiativeStatusEnum.enumValues)).max(200).optional(),
      teamIds: ids.optional(),
      ownerIds: ids.optional(),
      planIds: ids.optional(),
    })
    .default({}),
  card: z.object({ owner: z.boolean().default(true), progress: z.boolean().default(true) }).default({
    owner: true,
    progress: true,
  }),
  colorBy: z.enum(["status", "team"]).default("status"),
  zoom: z.enum(["week", "month", "quarter", "year"]).default("month"),
  showInactiveLanes: z.boolean().default(false),
});
export type RoadmapConfig = z.output<typeof roadmapConfigSchema>;
type InitiativeStatus = (typeof initiativeStatusEnum.enumValues)[number];

/** Fail closed: an absent sub-key is no filter; a present one keeps its valid entries (first 200) and becomes [] (matches nothing) if none survive. */
function parseFilters(raw: unknown): RoadmapConfig["filters"] {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const keep = (v: unknown, ok: (x: unknown) => boolean) =>
    (Array.isArray(v) ? v.filter(ok) : []).slice(0, 200);
  const out: RoadmapConfig["filters"] = {};
  if (src.statuses !== undefined)
    out.statuses = keep(src.statuses, (x) => initiativeStatusEnum.enumValues.includes(x as InitiativeStatus)) as InitiativeStatus[];
  for (const key of ["teamIds", "ownerIds", "planIds"] as const) {
    if (src[key] !== undefined) out[key] = keep(src[key], (x) => typeof x === "string" && x.length <= 36) as string[];
  }
  return out;
}

/** Never throws: each top-level key parses alone, so one bad key falls back to its default. */
export function parseRoadmapConfig(raw: unknown): RoadmapConfig {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(roadmapConfigSchema.shape)) {
    if (key === "filters") {
      out[key] = parseFilters(src[key]);
      continue;
    }
    const r = schema.safeParse(src[key]);
    out[key] = r.success ? r.data : schema.parse(undefined);
  }
  return out as RoadmapConfig;
}

export type RoadmapTemplateId =
  | "timeline_kr"
  | "timeline_team"
  | "timeline_owner"
  | "timeline_plan"
  | "kanban_status"
  | "now_next_later";

export const ROADMAP_TEMPLATES: ReadonlyArray<{
  id: RoadmapTemplateId;
  viewType: SavedRoadmap["viewType"];
  groupBy: RoadmapGroupBy;
}> = [
  { id: "timeline_kr", viewType: "timeline", groupBy: "key_result" },
  { id: "timeline_team", viewType: "timeline", groupBy: "team" },
  { id: "timeline_owner", viewType: "timeline", groupBy: "owner" },
  { id: "timeline_plan", viewType: "timeline", groupBy: "plan" },
  { id: "kanban_status", viewType: "kanban", groupBy: "none" },
  { id: "now_next_later", viewType: "now_next_later", groupBy: "none" },
];

export type RemovedFilterIds = { teamIds: string[]; ownerIds: string[]; planIds: string[] };

export type SavedRoadmap = {
  revision?: number;
  id: string;
  name: string;
  viewType: "timeline" | "kanban" | "now_next_later";
  config: RoadmapConfig;
  isBuiltIn: boolean;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
  removed: RemovedFilterIds;
  /** True while a public share link is on. */
  shared: boolean;
};

export type RoadmapShareState = { needsReview?: boolean; shared: boolean; createdAt: string | null };

export type RoadmapList = { roadmaps: SavedRoadmap[]; total: number; initiativeCount: number };
