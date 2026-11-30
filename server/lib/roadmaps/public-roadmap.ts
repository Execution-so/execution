/**
 * The public read of a shared roadmap. Whatever this returns, an outsider with
 * the link can read, so the answer is built field by field from an allow list:
 * no database id, no person, no private initiative field. The rows and cards
 * are the ones the app shows for the same config (Roadmap.tsx), from the same
 * shared rules.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import { plans } from "@shared/schema";
import { getWorkspace, getWorkspaceRoadmapData, getWorkspaceTeams } from "../../storage";
import { getRoadmapInWorkspace } from "./storage";
import { findShareByToken } from "./shares";
import { buildRoadmapRows, type RoadmapRowsContext } from "@shared/roadmap-rows";
import { isLaneInactive } from "@shared/roadmap-lane-activity";
import { boardShows } from "@shared/roadmap-board-columns";
import type { PublicRoadmap, PublicRoadmapInitiative, PublicRoadmapTeam } from "@shared/shared-roadmap";

// Copy stays in the client: an empty title or a bare status name is labelled by the page.
const LABELS: RoadmapRowsContext["labels"] = { all: "", unknownOwner: "", unnamedTeam: "", status: {} };

export async function readPublicRoadmap(token: string, now: Date): Promise<PublicRoadmap | null> {
  const share = await findShareByToken(token);
  if (!share) return null;
  const roadmap = await getRoadmapInWorkspace(share.roadmapId, share.workspaceId);
  if (!roadmap) return null;
  // A workspace made with no company name is "<first name>'s Workspace": a person's name, so outsiders do not get it.
  const rawName = (await getWorkspace(share.workspaceId))?.name ?? "";
  // A typed name can carry a curly apostrophe, or the modifier letter some keyboards send.
  const workspaceName = /^.+['\u2019\u02bc]s workspace$/i.test(rawName.trim()) ? null : rawName;
  const { config, viewType } = roadmap;
  // Owner rows are people's names; the PATCH route does not stop a shared roadmap turning to them, this does.
  if (config.groupBy === "owner") return { status: "unavailable", workspaceName, name: roadmap.name };

  const [fullData, allTeams, privatePlans] = await Promise.all([
    getWorkspaceRoadmapData(share.workspaceId),
    getWorkspaceTeams(share.workspaceId),
    db.select({ id: plans.id }).from(plans).where(and(eq(plans.workspaceId, share.workspaceId), eq(plans.visibility, "private"))),
  ]);
  // A private plan never reaches the public link: drop its lanes before anything is built from them.
  const hidden = new Set(privatePlans.map((p) => p.id));
  const data = { ...fullData, swimLanes: fullData.swimLanes.filter((l) => !hidden.has(l.planId)) };
  const ctx: RoadmapRowsContext = {
    teams: allTeams.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    memberEmails: new Map(),
    labels: LABELS,
  };

  const keyResultTitle = new Map<string, string>();
  for (const lane of data.swimLanes) for (const i of lane.initiatives) keyResultTitle.set(i.id, lane.keyResult.title);

  const teams: PublicRoadmapTeam[] = [];
  const teamRef = new Map<string, number>();
  const teamOf = (teamId: string): number | null => {
    const paletteIndex = allTeams.findIndex((t) => t.id === teamId);
    if (paletteIndex < 0) return null;
    if (!teamRef.has(teamId)) {
      const t = allTeams[paletteIndex];
      teamRef.set(teamId, teams.push({ name: t.name, color: t.color, paletteIndex }) - 1);
    }
    return teamRef.get(teamId)!;
  };

  type Lane = (typeof data.swimLanes)[number];
  type LaneInitiative = Lane["initiatives"][number];
  const rowsOf = (groupBy: typeof config.groupBy) =>
    buildRoadmapRows<LaneInitiative, Lane>(data.swimLanes, { ...config, groupBy }, ctx, roadmap.removed).rows;

  const keys = new Map<string, string>();
  const toPublic = (i: LaneInitiative): PublicRoadmapInitiative => {
    if (!keys.has(i.id)) keys.set(i.id, `i${keys.size}`);
    return {
      key: keys.get(i.id)!,
      title: i.title,
      status: i.status,
      startDate: i.startDate,
      endDate: i.endDate,
      // A team name is on screen only through team colouring or a team row.
      team: config.colorBy === "team" ? teamOf(i.teamId) : null,
      progress: config.card.progress ? Number(i.progressPercentage ?? 0) : null,
      keyResultTitle: keyResultTitle.get(i.id) ?? "",
    };
  };
  const base = { status: "ok" as const, workspaceName, name: roadmap.name, colorBy: config.colorBy };

  if (viewType !== "timeline") {
    const today = now.toISOString().slice(0, 10);
    const statuses = config.filters.statuses;
    const cards = rowsOf("none")
      .flatMap((r) => r.initiatives)
      .filter((i) => boardShows(viewType, i, statuses, today))
      .map(toPublic);
    return { ...base, teams, viewType, statuses, cards };
  }

  const all = rowsOf(config.groupBy);
  const rows = (config.showInactiveLanes ? all : all.filter((r) => !isLaneInactive(r, now))).map((r) => ({
    title: r.title,
    qualifier: r.qualifier,
    team: config.groupBy === "team" ? teamOf(r.key) : null,
    initiatives: r.initiatives.map(toPublic),
  }));
  const dependencies = data.dependencies
    .filter((d) => keys.has(d.fromInitiativeId) && keys.has(d.toInitiativeId))
    .map((d) => ({ from: keys.get(d.fromInitiativeId)!, to: keys.get(d.toInitiativeId)! }));
  return { ...base, teams, viewType, groupBy: config.groupBy, zoom: config.zoom, rows, dependencies };
}
