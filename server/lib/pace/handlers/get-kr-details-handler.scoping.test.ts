/**
 * Real-DB test for backlog item (3) from PR #200's whole-branch review:
 * get_kr_details hydrated KR relationships by krId alone
 * (storage.getKrRelationships), so an edge between a KR the caller owns and a
 * KR in ANOTHER workspace surfaced that foreign KR's id in Pace. C5
 * (createKrRelationshipInWorkspace) stops NEW foreign edges; this covers edges
 * that already exist in the table.
 *
 * Same harness as routes/decisions.scoping.test.ts: remap the db-stub alias
 * back to the real db as the FIRST mock, seed two workspaces, inject the
 * foreign edges directly (one per direction), and assert the read excludes
 * them while the rows themselves stay put.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";

vi.mock("../../dashboard/__mocks__/db-stub", () => import("../../../../server/db"));

import { db } from "../../../../server/db";
import { keyResults, krRelationships } from "@shared/schema";
import { inArray } from "drizzle-orm";
import {
  seedTwoWorkspaces,
  type TwoWorkspaceFixture,
} from "../../../__test-helpers/workspace-fixture";
import { getKrDetails } from "./get-kr-details-handler";

let fx: TwoWorkspaceFixture;
let aSecondKrId: string;
let edgeIds: string[];

const ctx = (workspaceId: string) =>
  ({
    workspaceId,
    userId: fx.userId,
    userRole: "editor",
    conversationId: "c_test",
    auditActor: { userId: fx.userId },
  }) as any;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  aSecondKrId = randomUUID();
  await db.insert(keyResults).values({
    id: aSecondKrId,
    objectiveId: fx.a.objectiveId,
    title: "Second KR",
    ownerId: fx.userId,
  });
  const rows = await db
    .insert(krRelationships)
    .values([
      // Own edge: both ends inside workspace A.
      { krId: fx.a.krId, relatedKrId: aSecondKrId, relationshipType: "dependency" },
      // Foreign edges, one per direction: A's KR <-> B's KR.
      { krId: fx.a.krId, relatedKrId: fx.b.krId, relationshipType: "related" },
      { krId: fx.b.krId, relatedKrId: fx.a.krId, relationshipType: "parent" },
    ])
    .returning({ id: krRelationships.id });
  edgeIds = rows.map((r) => r.id);
}, 30_000);

afterAll(async () => {
  // Workspace delete cascades to KRs, which cascades to kr_relationships.
  await fx.cleanup();
});

describe("get_kr_details relationships are scoped to the caller's workspace", () => {
  it("returns only the edge whose both ends live in workspace A", async () => {
    const result = await getKrDetails({ keyResultId: fx.a.krId }, ctx(fx.a.workspaceId));

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.relationships).toEqual([{ kind: "dependency", relatedKrId: aSecondKrId }]);
  });

  it("returns no edges for B's KR - both of its edges point into workspace A", async () => {
    const result = await getKrDetails({ keyResultId: fx.b.krId }, ctx(fx.b.workspaceId));

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data.relationships).toEqual([]);
  });

  it("the foreign edges still exist - the read filtered them, nothing removed them", async () => {
    const rows = await db
      .select({ id: krRelationships.id })
      .from(krRelationships)
      .where(inArray(krRelationships.id, edgeIds));

    expect(rows).toHaveLength(3);
  });
});
