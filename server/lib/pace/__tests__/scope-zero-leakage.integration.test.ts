// D8 load-bearing zero-leakage integration test.
//
// Single test that exercises all THREE scope-filter helpers simultaneously:
//   - paceKnowledgeScopeFilter   (T4 — workspace_integration_knowledge)
//   - recallMemory               (T6 — workspace_memories)
//   - documentVisibilityFilter   (T8 — documents)
//
// Two workspaces × two users × two teams with deliberately overlapping IDs
// (userA + userB exist in BOTH wsA and wsB) so cross-tenant leakage CANNOT
// pass via "wrong user ID" — only through real helper bugs.
//
// IRON RULE: if an assertion fails, FIX THE HELPER (not the test). The 6
// assertions encode the contract every helper must honor; weakening the
// test weakens the multi-tenant guarantee for all of Pace.
//
// Real-Postgres test — uses "../../../db" to bypass the vitest db-stub alias
// (see vitest.config.ts for the long-form explanation).

import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import { db, pool } from "../../../db";
import {
  workspaces,
  users,
  teams,
  userTeamRoles,
  documents,
  workspaceIntegrationKnowledge,
} from "@shared/schema";
import { paceKnowledgeScopeFilter } from "../knowledge/scope-filter";
import { documentVisibilityFilter } from "../../documents/visibility-filter";
import { isCloud } from "../../../test-support/edition";
// Pace memory is paid: loaded lazily so the public copy never resolves it.
const recallMemory: typeof import("../memory/storage").recallMemory = async (args) =>
  (await import("../memory/storage")).recallMemory(args);

describe("3-dim zero-leakage: R4 + memories + Documents", () => {
  let wsA: string, wsB: string;
  let userA: string, userB: string;
  let teamA: string, teamB: string;

  beforeEach(async () => {
    wsA = randomUUID();
    wsB = randomUUID();
    userA = randomUUID();
    userB = randomUUID();
    teamA = randomUUID();
    teamB = randomUUID();

    // Users (seed pattern from T4/T5/T6 — `as any` because some optional
    // columns like passwordHash are not in the insert payload).
    for (const id of [userA, userB]) {
      await db.insert(users).values({
        id,
        email: `${id}@t.com`,
        fullName: "T",
        status: "active",
      } as any);
    }

    // Workspaces (slug required; no ownerId on the schema).
    await db.insert(workspaces).values({
      id: wsA,
      name: "A",
      slug: `a-${wsA.slice(-8)}`,
      plan: "pro",
    } as any);
    await db.insert(workspaces).values({
      id: wsB,
      name: "B",
      slug: `b-${wsB.slice(-8)}`,
      plan: "pro",
    } as any);

    // Teams in wsA only. wsB has no teams — that's intentional so the
    // cross-tenant assertions never hit team-scoped rows in wsB.
    await db.insert(teams).values({ id: teamA, workspaceId: wsA, name: "Eng" });
    await db.insert(teams).values({ id: teamB, workspaceId: wsA, name: "Sales" });

    // userA is on teamA only. userB is on no team in wsA. This is the
    // critical seed for the team-scope assertions.
    await db.insert(userTeamRoles).values({
      userId: userA,
      teamId: teamA,
      role: "lead",
      isPrimaryTeam: true,
    } as any);

    // === R4 rows in wsA ===
    await db.insert(workspaceIntegrationKnowledge).values([
      {
        workspaceId: wsA,
        integrationType: "linear",
        scopeKind: "workspace",
        knowledgeKey: "wsA-shared",
        knowledgeValue: "wsA-shared-value",
        source: "oauth_probe",
        confidence: "1.00",
      },
      {
        workspaceId: wsA,
        integrationType: "linear",
        scopeKind: "user",
        scopeUserId: userA,
        knowledgeKey: "wsA-userA-private",
        knowledgeValue: "userA-only",
        source: "user_taught",
        confidence: "1.00",
      },
      {
        workspaceId: wsA,
        integrationType: "linear",
        scopeKind: "user",
        scopeUserId: userB,
        knowledgeKey: "wsA-userB-private",
        knowledgeValue: "userB-only",
        source: "user_taught",
        confidence: "1.00",
      },
    ]);
    // === R4 row in wsB (cross-tenant — must NEVER leak to wsA queries) ===
    await db.insert(workspaceIntegrationKnowledge).values({
      workspaceId: wsB,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "wsB-secret",
      knowledgeValue: "wsB-secret-value",
      source: "oauth_probe",
      confidence: "1.00",
    });

    // === Memory rows ===
    // Fixed vector (all 0.5) so cosine similarity isn't the filter — the
    // SCOPE FILTER is what gates results. Every row will tie on similarity,
    // so anything that comes back has been allowed through scope.
    const v = new Array(1536).fill(0.5);
    await pool.query(
      `
      INSERT INTO workspace_memories (id, workspace_id, content, kind, scope_kind, source, confidence, embedding)
      VALUES (gen_random_uuid(), $1, 'wsA-shared-mem', 'fact', 'workspace', 'pace_noted', 1.00, $2::vector),
             (gen_random_uuid(), $1, 'wsA-userB-private-mem', 'fact', 'user', 'user_explicit', 1.00, $2::vector),
             (gen_random_uuid(), $3, 'wsB-secret-mem', 'fact', 'workspace', 'pace_noted', 1.00, $2::vector)
    `,
      [wsA, JSON.stringify(v), wsB]
    );
    // The 'user' scope_kind row above was inserted without scope_user_id —
    // set it now to userB so the team-scope test below can distinguish.
    await pool.query(
      `
      UPDATE workspace_memories SET scope_user_id = $1
      WHERE workspace_id = $2 AND scope_kind = 'user' AND scope_user_id IS NULL
    `,
      [userB, wsA]
    );
    // Add team-scope memory in wsA scoped to teamA. Only userA (on teamA)
    // can see; userB (not on teamA) cannot.
    await pool.query(
      `
      INSERT INTO workspace_memories (id, workspace_id, content, kind, scope_kind, scope_team_id, source, confidence, embedding)
      VALUES (gen_random_uuid(), $1, 'wsA-teamA-mem', 'fact', 'team', $2, 'pace_noted', 1.00, $3::vector)
    `,
      [wsA, teamA, JSON.stringify(v)]
    );

    // === Documents ===
    await db.insert(documents).values([
      {
        id: randomUUID(),
        workspaceId: wsA,
        uploadedByUserId: userA,
        title: "wsA-shared-doc",
        fileName: "x.pdf",
        fileType: "pdf",
        fileSizeBytes: 1,
        storagePath: "p1",
        visibility: "workspace",
      },
      {
        id: randomUUID(),
        workspaceId: wsA,
        uploadedByUserId: userA,
        title: "wsA-userA-private-doc",
        fileName: "y.pdf",
        fileType: "pdf",
        fileSizeBytes: 1,
        storagePath: "p2",
        visibility: "private",
      },
      {
        id: randomUUID(),
        workspaceId: wsB,
        uploadedByUserId: userB,
        title: "wsB-secret-doc",
        fileName: "z.pdf",
        fileType: "pdf",
        fileSizeBytes: 1,
        storagePath: "p3",
        visibility: "workspace",
      },
    ]);
  });

  it("R4 — userA in wsA sees workspace + own user, NOT userB's, NOT wsB", async () => {
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(paceKnowledgeScopeFilter({ workspaceId: wsA, currentUserId: userA }));
    const keys = rows.map((r) => r.knowledgeKey).sort();
    expect(keys).toEqual(["wsA-shared", "wsA-userA-private"]);
  });

  it("R4 — cross-tenant: userA in wsB sees ONLY wsB workspace rows", async () => {
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(paceKnowledgeScopeFilter({ workspaceId: wsB, currentUserId: userA }));
    expect(rows).toHaveLength(1);
    expect(rows[0].knowledgeKey).toBe("wsB-secret");
  });

  it.runIf(isCloud)("Memories — userA in wsA sees workspace + teamA (member of) + NOT userB-private + NOT wsB", async () => {
    const v = new Array(1536).fill(0.5);
    const memories = await recallMemory({
      workspaceId: wsA,
      queryVector: v,
      currentUserId: userA,
      limit: 20,
    });
    const contents = memories.map((m) => m.content);
    expect(contents).toContain("wsA-shared-mem");
    expect(contents).toContain("wsA-teamA-mem"); // userA is on teamA
    expect(contents).not.toContain("wsA-userB-private-mem"); // scoped to userB
    expect(contents).not.toContain("wsB-secret-mem"); // cross-tenant
  });

  it.runIf(isCloud)("Memories — userB in wsA sees workspace + own private, NOT teamA (not a member)", async () => {
    const v = new Array(1536).fill(0.5);
    const memories = await recallMemory({
      workspaceId: wsA,
      queryVector: v,
      currentUserId: userB,
      limit: 20,
    });
    const contents = memories.map((m) => m.content);
    expect(contents).toContain("wsA-shared-mem");
    expect(contents).toContain("wsA-userB-private-mem"); // scoped to userB
    expect(contents).not.toContain("wsA-teamA-mem"); // userB not on teamA
  });

  it("Documents — userA in wsA sees workspace + own private, NOT wsB", async () => {
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: wsA, currentUserId: userA }));
    const titles = rows.map((r) => r.title).sort();
    expect(titles).toEqual(["wsA-shared-doc", "wsA-userA-private-doc"]);
  });

  it("Documents — cross-tenant: userA in wsB sees only wsB shared docs", async () => {
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: wsB, currentUserId: userA }));
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("wsB-secret-doc");
  });
});
