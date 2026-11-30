import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// storage-scoped.ts imports db via the natural "./db" path, which
// vitest.config.ts aliases to server/lib/dashboard/__mocks__/db-stub.ts for
// unit tests. This suite asserts REAL Postgres scoping behavior, so remap
// that stub module id to the real db module - storage-scoped.ts then runs
// on Postgres under test instead of the empty-object stub.
vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));

// Avoid the strategy-graph event logger pulling in its own real-DB import
// during module load. Not exercised by these readers today, but Task 2
// appends writers to this file that do log strategy events.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { db } from "../server/db";
import {
  keyResults,
  krRelationships,
  krPredictions,
  teams,
  plans,
  initiatives,
  integrations,
  agentActions,
  strategyRooms,
  strategicDecisions,
} from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import {
  findKeyResultsByTitleInWorkspace,
  getKeyResultInWorkspace,
  getObjectiveInWorkspace,
  updateKeyResultInWorkspace,
  deleteKeyResultInWorkspace,
  updateObjectiveInWorkspace,
  deleteObjectiveInWorkspace,
  getPlanKrPredictionsInWorkspace,
  createKrRelationshipInWorkspace,
  deleteKrRelationshipInWorkspace,
  getInitiativeInWorkspace,
  updatePlanInWorkspace,
  deletePlanInWorkspace,
  updateInitiativeInWorkspace,
  deleteInitiativeInWorkspace,
  updateTeamInWorkspace,
  deleteTeamInWorkspace,
  updateIntegrationInWorkspace,
  deleteIntegrationInWorkspace,
  updateAgentActionInWorkspace,
  updateStrategyRoomInWorkspace,
  updateStrategicDecisionInWorkspace,
} from "./storage-scoped";
import { logStrategyEvent } from "./lib/strategy-graph/event-logger";

let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("getKeyResultInWorkspace", () => {
  it("returns the KR when the workspace owns it", async () => {
    const kr = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    expect(kr?.id).toBe(fx.a.krId);
  });

  it("returns undefined for a KR in another workspace", async () => {
    const kr = await getKeyResultInWorkspace(fx.a.krId, fx.b.workspaceId);
    expect(kr).toBeUndefined();
  });

  it("returns undefined for an unknown id, same as a cross-workspace id", async () => {
    const kr = await getKeyResultInWorkspace("00000000-0000-0000-0000-000000000000", fx.a.workspaceId);
    expect(kr).toBeUndefined();
  });
});

describe("findKeyResultsByTitleInWorkspace", () => {
  it("finds a Key Result by some of its words, only in its own workspace", async () => {
    await db.insert(keyResults).values([
      { id: randomUUID(), objectiveId: fx.a.objectiveId, ownerId: fx.userId, title: "LinkedIn audience and engagement growth" },
      { id: randomUUID(), objectiveId: fx.a.objectiveId, ownerId: fx.userId, title: "LinkedIn growth" },
    ]);
    const found = await findKeyResultsByTitleInWorkspace("the linkedin GROWTH kr", fx.a.workspaceId);
    expect(found.map((k) => k.title)).toEqual([]); // "the" and "kr" are words too: every word must match
    const byWords = await findKeyResultsByTitleInWorkspace("LinkedIn growth", fx.a.workspaceId);
    expect(byWords.map((k) => k.title)).toEqual(["LinkedIn growth", "LinkedIn audience and engagement growth"]);
    expect(await findKeyResultsByTitleInWorkspace("LinkedIn growth", fx.b.workspaceId)).toEqual([]);
    expect(await findKeyResultsByTitleInWorkspace("% _", fx.a.workspaceId)).toEqual([]);
  });
});

describe("getObjectiveInWorkspace", () => {
  it("returns the objective when the workspace owns it", async () => {
    const obj = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    expect(obj?.id).toBe(fx.a.objectiveId);
  });

  it("returns undefined for an objective in another workspace", async () => {
    const obj = await getObjectiveInWorkspace(fx.a.objectiveId, fx.b.workspaceId);
    expect(obj).toBeUndefined();
  });
});

describe("updateKeyResultInWorkspace", () => {
  it("updates the KR when the workspace owns it", async () => {
    const updated = await updateKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId, {
      title: "Renamed by owner",
    });
    expect(updated?.title).toBe("Renamed by owner");
  });

  it("does not update a KR in another workspace", async () => {
    const before = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    const result = await updateKeyResultInWorkspace(fx.a.krId, fx.b.workspaceId, {
      title: "Hijacked",
    });
    expect(result).toBeUndefined();

    const after = await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId);
    expect(after?.title).toBe(before?.title);
  });

  it("logs an okr_modified event on a successful scoped update, not on a cross-workspace attempt", async () => {
    vi.mocked(logStrategyEvent).mockClear();

    await updateKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId, {
      title: "Event check",
    });
    expect(logStrategyEvent).toHaveBeenCalledTimes(1);
    expect(logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: fx.a.workspaceId,
        eventType: "okr_modified",
        entityType: "key_result",
        entityId: fx.a.krId,
      }),
    );

    vi.mocked(logStrategyEvent).mockClear();
    await updateKeyResultInWorkspace(fx.a.krId, fx.b.workspaceId, {
      title: "Hijacked again",
    });
    expect(logStrategyEvent).not.toHaveBeenCalled();
  });
});

describe("deleteKeyResultInWorkspace", () => {
  it("does not delete a KR in another workspace", async () => {
    const deleted = await deleteKeyResultInWorkspace(fx.a.krId, fx.b.workspaceId);
    expect(deleted).toBe(false);
    expect(await getKeyResultInWorkspace(fx.a.krId, fx.a.workspaceId)).toBeDefined();
  });
});

describe("updateObjectiveInWorkspace", () => {
  it("does not update an objective in another workspace", async () => {
    const before = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    const result = await updateObjectiveInWorkspace(fx.a.objectiveId, fx.b.workspaceId, {
      title: "Hijacked",
    });
    expect(result).toBeUndefined();

    const after = await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId);
    expect(after?.title).toBe(before?.title);
  });
});

describe("deleteObjectiveInWorkspace", () => {
  it("does not delete an objective in another workspace", async () => {
    const deleted = await deleteObjectiveInWorkspace(fx.a.objectiveId, fx.b.workspaceId);
    expect(deleted).toBe(false);
    expect(await getObjectiveInWorkspace(fx.a.objectiveId, fx.a.workspaceId)).toBeDefined();
  });
});

describe("getPlanKrPredictionsInWorkspace", () => {
  it("returns no predictions for a plan in another workspace", async () => {
    const rows = await getPlanKrPredictionsInWorkspace(fx.a.planId, fx.b.workspaceId);
    expect(rows).toEqual([]);
  });

  it("keeps only the latest prediction per KR (R17: matches storage.getPlanKrPredictions semantics)", async () => {
    const older = new Date(Date.now() - 60 * 60 * 1000);
    const newer = new Date();
    // Cleanup: krPredictions.keyResultId cascades from keyResults (onDelete:
    // "cascade" in shared/schema.ts), which cascades from fx.a.workspaceId -
    // fx.cleanup() in afterAll covers these rows, no manual delete needed.
    await db.insert(krPredictions).values([
      {
        workspaceId: fx.a.workspaceId,
        keyResultId: fx.a.krId,
        achievementProbability: 40,
        confidence: "low",
        factors: [],
        predictedFinalValue: "10",
        predictedAt: older,
      },
      {
        workspaceId: fx.a.workspaceId,
        keyResultId: fx.a.krId,
        achievementProbability: 80,
        confidence: "high",
        factors: [],
        predictedFinalValue: "90",
        predictedAt: newer,
      },
    ]);

    const rows = await getPlanKrPredictionsInWorkspace(fx.a.planId, fx.a.workspaceId);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.achievementProbability).toBe(80);
    expect(rows[0]?.predictedAt.getTime()).toBe(newer.getTime());
  });
});

describe("deleteKrRelationshipInWorkspace", () => {
  it("does not delete a relationship from another workspace, but deletes it from the owning one", async () => {
    const secondKrId = randomUUID();
    await db.insert(keyResults).values({
      id: secondKrId,
      objectiveId: fx.a.objectiveId,
      title: "Second KR",
      ownerId: fx.userId,
    });
    const [rel] = await db
      .insert(krRelationships)
      .values({ krId: fx.a.krId, relatedKrId: secondKrId, relationshipType: "related" })
      .returning();

    const deniedDelete = await deleteKrRelationshipInWorkspace(rel!.id, fx.b.workspaceId);
    expect(deniedDelete).toBe(false);
    expect(
      await db.select().from(krRelationships).where(eq(krRelationships.id, rel!.id)),
    ).toHaveLength(1);

    const allowedDelete = await deleteKrRelationshipInWorkspace(rel!.id, fx.a.workspaceId);
    expect(allowedDelete).toBe(true);
  });
});

describe("createKrRelationshipInWorkspace", () => {
  it("rejects a relationship pointing at another workspace's KR, inserts nothing, logs nothing", async () => {
    vi.mocked(logStrategyEvent).mockClear();

    const result = await createKrRelationshipInWorkspace(fx.a.workspaceId, {
      krId: fx.a.krId,
      relatedKrId: fx.b.krId,
      relationshipType: "related",
    });

    expect(result).toBeUndefined();
    expect(logStrategyEvent).not.toHaveBeenCalled();
    expect(
      await db
        .select()
        .from(krRelationships)
        .where(and(eq(krRelationships.krId, fx.a.krId), eq(krRelationships.relatedKrId, fx.b.krId))),
    ).toHaveLength(0);
  });

  it("creates a relationship between two KRs the workspace owns and logs an alignment_created event", async () => {
    const secondKrId = randomUUID();
    await db.insert(keyResults).values({
      id: secondKrId,
      objectiveId: fx.a.objectiveId,
      title: "Third KR",
      ownerId: fx.userId,
    });
    vi.mocked(logStrategyEvent).mockClear();

    const rel = await createKrRelationshipInWorkspace(fx.a.workspaceId, {
      krId: fx.a.krId,
      relatedKrId: secondKrId,
      relationshipType: "related",
    });

    expect(rel?.krId).toBe(fx.a.krId);
    expect(rel?.relatedKrId).toBe(secondKrId);
    expect(logStrategyEvent).toHaveBeenCalledTimes(1);
    expect(logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: fx.a.workspaceId,
        eventType: "alignment_created",
        entityType: "kr_relationship",
        entityId: rel!.id,
        source: "manual",
        payload: { krId: fx.a.krId, relatedKrId: secondKrId, type: "related" },
      }),
    );
  });
});

// Task 8a: scoped helpers for the direct-workspaceId tables (plans,
// initiatives, teams, integrations). Step 4 (migrating callers) is out of
// scope here - these tests only exercise storage-scoped.ts directly.

describe("updatePlanInWorkspace", () => {
  it("does not update a plan in another workspace, and only logs plan_completed on the owning workspace's update", async () => {
    vi.mocked(logStrategyEvent).mockClear();
    const denied = await updatePlanInWorkspace(fx.a.planId, fx.b.workspaceId, {
      status: "completed",
    });
    expect(denied).toBeUndefined();
    expect(logStrategyEvent).not.toHaveBeenCalled();

    vi.mocked(logStrategyEvent).mockClear();
    const completed = await updatePlanInWorkspace(fx.a.planId, fx.a.workspaceId, {
      status: "completed",
    });
    expect(completed?.status).toBe("completed");
    expect(logStrategyEvent).toHaveBeenCalledTimes(1);
    expect(logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: fx.a.workspaceId,
        eventType: "plan_completed",
        entityType: "plan",
        entityId: fx.a.planId,
      }),
    );
  });
});

describe("updateInitiativeInWorkspace", () => {
  it("does not update an initiative in another workspace", async () => {
    const before = await getInitiativeInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    const result = await updateInitiativeInWorkspace(fx.a.initiativeId, fx.b.workspaceId, {
      title: "Hijacked",
    });
    expect(result).toBeUndefined();

    const after = await getInitiativeInWorkspace(fx.a.initiativeId, fx.a.workspaceId);
    expect(after?.title).toBe(before?.title);
  });

  it("logs initiative_blocked on a same-workspace status change to blocked, not on a cross-workspace attempt", async () => {
    vi.mocked(logStrategyEvent).mockClear();

    const blocked = await updateInitiativeInWorkspace(fx.a.initiativeId, fx.a.workspaceId, {
      status: "blocked",
    });
    expect(blocked?.status).toBe("blocked");
    expect(logStrategyEvent).toHaveBeenCalledTimes(1);
    expect(logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: fx.a.workspaceId,
        eventType: "initiative_blocked",
        entityType: "initiative",
        entityId: fx.a.initiativeId,
      }),
    );

    vi.mocked(logStrategyEvent).mockClear();
    const denied = await updateInitiativeInWorkspace(fx.a.initiativeId, fx.b.workspaceId, {
      status: "blocked",
    });
    expect(denied).toBeUndefined();
    expect(logStrategyEvent).not.toHaveBeenCalled();
  });
});

describe("deleteTeamInWorkspace", () => {
  it("does not delete a team in another workspace", async () => {
    const deniedDelete = await deleteTeamInWorkspace(fx.a.teamId, fx.b.workspaceId);
    expect(deniedDelete).toBe(false);
    expect(await db.select().from(teams).where(eq(teams.id, fx.a.teamId))).toHaveLength(1);
  });

  it("refuses to delete the default team", async () => {
    const defaultTeamId = randomUUID();
    await db.insert(teams).values({
      id: defaultTeamId,
      workspaceId: fx.a.workspaceId,
      name: `Default-${randomUUID()}`,
      isDefault: true,
    });

    await expect(deleteTeamInWorkspace(defaultTeamId, fx.a.workspaceId)).rejects.toThrow(
      "Cannot delete the default team",
    );
  });

  it("deletes a non-default team owned by the workspace", async () => {
    const extraTeamId = randomUUID();
    await db.insert(teams).values({
      id: extraTeamId,
      workspaceId: fx.a.workspaceId,
      name: `Extra-${randomUUID()}`,
    });

    const deleted = await deleteTeamInWorkspace(extraTeamId, fx.a.workspaceId);
    expect(deleted).toBe(true);
  });
});

describe("deleteIntegrationInWorkspace", () => {
  it("returns false for a nonexistent integration (proves the boolean contract without seeding)", async () => {
    const deleted = await deleteIntegrationInWorkspace(randomUUID(), fx.a.workspaceId);
    expect(deleted).toBe(false);
  });
});

// Finding 6: the 8 direct-column helpers below had no test proving a
// cross-workspace WRITE against a REAL row is a no-op (some had no test at
// all; deleteIntegrationInWorkspace's only had a nonexistent-id case).
describe("cross-workspace writes are a no-op (direct-column helpers)", () => {
  const integrationId = randomUUID();
  const agentActionId = randomUUID();
  const strategyRoomId = randomUUID();
  const strategicDecisionId = randomUUID();

  beforeAll(async () => {
    await db.insert(integrations).values({
      id: integrationId,
      workspaceId: fx.a.workspaceId,
      integrationType: "jira",
      credentials: {},
    });
    await db.insert(agentActions).values({
      id: agentActionId,
      workspaceId: fx.a.workspaceId,
      initiatedByUserId: fx.userId,
      actionType: "auto_checkin",
      actionPayload: {},
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    await db.insert(strategyRooms).values({
      id: strategyRoomId,
      workspaceId: fx.a.workspaceId,
      title: "Room",
      roomType: "ad_hoc",
      createdByUserId: fx.userId,
    });
    await db.insert(strategicDecisions).values({
      id: strategicDecisionId,
      workspaceId: fx.a.workspaceId,
      title: "Decision",
      decidedByUserId: fx.userId,
    });
  });

  type NoOpCase = {
    name: string;
    run: () => Promise<unknown>;
    expected: boolean | undefined;
    unchanged: () => Promise<boolean>;
  };

  const cases: NoOpCase[] = [
    {
      name: "deletePlanInWorkspace",
      run: () => deletePlanInWorkspace(fx.a.planId, fx.b.workspaceId),
      expected: false,
      unchanged: async () =>
        (await db.select().from(plans).where(eq(plans.id, fx.a.planId))).length === 1,
    },
    {
      name: "deleteInitiativeInWorkspace",
      run: () => deleteInitiativeInWorkspace(fx.a.initiativeId, fx.b.workspaceId),
      expected: false,
      unchanged: async () =>
        (await db.select().from(initiatives).where(eq(initiatives.id, fx.a.initiativeId))).length === 1,
    },
    {
      name: "updateTeamInWorkspace",
      run: () => updateTeamInWorkspace(fx.a.teamId, fx.b.workspaceId, { name: "Hijacked" }),
      expected: undefined,
      unchanged: async () => {
        const [row] = await db.select().from(teams).where(eq(teams.id, fx.a.teamId));
        return row?.name !== "Hijacked";
      },
    },
    {
      name: "updateIntegrationInWorkspace",
      run: () =>
        updateIntegrationInWorkspace(integrationId, fx.b.workspaceId, {
          integrationName: "Hijacked",
        }),
      expected: undefined,
      unchanged: async () => {
        const [row] = await db.select().from(integrations).where(eq(integrations.id, integrationId));
        return row?.integrationName !== "Hijacked";
      },
    },
    {
      name: "deleteIntegrationInWorkspace",
      run: () => deleteIntegrationInWorkspace(integrationId, fx.b.workspaceId),
      expected: false,
      unchanged: async () =>
        (await db.select().from(integrations).where(eq(integrations.id, integrationId))).length === 1,
    },
    {
      name: "updateAgentActionInWorkspace",
      run: () => updateAgentActionInWorkspace(agentActionId, fx.b.workspaceId, { status: "approved" }),
      expected: undefined,
      unchanged: async () => {
        const [row] = await db.select().from(agentActions).where(eq(agentActions.id, agentActionId));
        return row?.status === "proposed";
      },
    },
    {
      name: "updateStrategyRoomInWorkspace",
      run: () => updateStrategyRoomInWorkspace(strategyRoomId, fx.b.workspaceId, { title: "Hijacked" }),
      expected: undefined,
      unchanged: async () => {
        const [row] = await db.select().from(strategyRooms).where(eq(strategyRooms.id, strategyRoomId));
        return row?.title !== "Hijacked";
      },
    },
    {
      name: "updateStrategicDecisionInWorkspace",
      run: () =>
        updateStrategicDecisionInWorkspace(strategicDecisionId, fx.b.workspaceId, {
          title: "Hijacked",
        }),
      expected: undefined,
      unchanged: async () => {
        const [row] = await db
          .select()
          .from(strategicDecisions)
          .where(eq(strategicDecisions.id, strategicDecisionId));
        return row?.title !== "Hijacked";
      },
    },
  ];

  it.each(cases)("$name: cross-workspace call is a no-op", async ({ run, expected, unchanged }) => {
    expect(await run()).toBe(expected);
    expect(await unchanged()).toBe(true);
  });
});
