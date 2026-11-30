import { initiativeStatusEnum } from "./schema";
import type { RemovedFilterIds, RoadmapConfig, RoadmapGroupBy } from "./roadmaps";

export type RoadmapLaneLike<I> = {
  keyResult: { id: string; title: string };
  objectiveId: string;
  objectiveTitle: string;
  planId: string;
  planName: string;
  initiatives: I[];
};

export type RowInitiative = { status: string; teamId: string; ownerId: string; ownerName?: string | null };

export type RoadmapRow<I, L> = {
  key: string;
  groupBy: RoadmapGroupBy;
  title: string;
  qualifier: string | null;
  count: number;
  swatch: string | null;
  lane: L | null;
  initiatives: I[];
};

export type RoadmapRowsContext = {
  teams: { id: string; name: string; color: string | null }[];
  memberEmails: Map<string, string>;
  labels: RoadmapRowLabels;
};

export type RoadmapRowLabels = { all: string; unknownOwner: string; unnamedTeam: string; status: Record<string, string> };

/** An absent filter is no filter; a present one (even []) matches only its listed ids, minus removed ones. */
function allows(list: readonly string[] | undefined, value: string, removed: string[]) {
  return list === undefined || (list.includes(value) && !removed.includes(value));
}

/** Takes a removed id out of its filter. The last id drops the sub-key (All): [] would match nothing. */
export function withoutRemovedId(config: RoadmapConfig, kind: keyof RemovedFilterIds, id: string): RoadmapConfig {
  const list = config.filters[kind];
  if (!list) return config;
  const next = list.filter((x) => x !== id);
  const { [kind]: _dropped, ...rest } = config.filters;
  return { ...config, filters: next.length > 0 ? { ...rest, [kind]: next } : rest };
}

const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });

export function buildRoadmapRows<I extends RowInitiative, L extends RoadmapLaneLike<I>>(
  lanes: L[],
  config: RoadmapConfig,
  ctx: RoadmapRowsContext,
  removed: RemovedFilterIds,
): { rows: RoadmapRow<I, L>[]; visibleCount: number } {
  const { statuses, teamIds, ownerIds, planIds } = config.filters;
  const teamById = new Map(ctx.teams.map((t) => [t.id, t]));
  const groups = new Map<string, RoadmapRow<I, L>>();
  let visibleCount = 0;

  for (const lane of lanes) {
    for (const init of lane.initiatives) {
      if (
        !(statuses === undefined || statuses.includes(init.status as (typeof statuses)[number])) ||
        !allows(teamIds, init.teamId, removed.teamIds) ||
        !allows(ownerIds, init.ownerId, removed.ownerIds) ||
        !allows(planIds, lane.planId, removed.planIds)
      )
        continue;
      visibleCount++;

      let key: string;
      let title: string;
      let swatch: string | null = null;
      let rowLane: L | null = null;
      switch (config.groupBy) {
        case "key_result":
          key = lane.keyResult.id;
          title = lane.keyResult.title;
          rowLane = lane;
          break;
        case "objective":
          key = lane.objectiveId;
          title = lane.objectiveTitle;
          break;
        case "plan":
          key = lane.planId;
          title = lane.planName;
          break;
        case "team": {
          const team = teamById.get(init.teamId);
          key = init.teamId;
          title = team?.name ?? ctx.labels.unnamedTeam;
          swatch = team?.color ?? null;
          break;
        }
        case "owner":
          key = init.ownerId;
          title = init.ownerName ?? ctx.labels.unknownOwner;
          break;
        case "status":
          key = init.status;
          title = ctx.labels.status[init.status] ?? init.status;
          break;
        default:
          key = "all";
          title = ctx.labels.all;
      }
      let row = groups.get(key);
      if (!row) {
        row = { key, groupBy: config.groupBy, title, qualifier: null, count: 0, swatch, lane: rowLane, initiatives: [] };
        groups.set(key, row);
      }
      row.initiatives.push(init);
      row.count++;
    }
  }

  const rows = Array.from(groups.values());
  if (config.groupBy === "plan" || config.groupBy === "team" || config.groupBy === "owner") rows.sort(byTitle);
  else if (config.groupBy === "status") {
    const order = initiativeStatusEnum.enumValues as readonly string[];
    rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }

  if (config.groupBy === "objective" || config.groupBy === "owner") {
    const planOf = new Map(lanes.map((l) => [l.objectiveId, l.planName]));
    for (const row of rows) {
      if (rows.filter((r) => r.title === row.title).length < 2) continue;
      row.qualifier =
        config.groupBy === "objective" ? (planOf.get(row.key) ?? null) : (ctx.memberEmails.get(row.key) ?? null);
    }
  }
  return { rows, visibleCount };
}
