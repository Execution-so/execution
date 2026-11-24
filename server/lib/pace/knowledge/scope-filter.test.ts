// Cross-tenant + cross-user zero-leakage tests for the scope-filter helper.
// Backs D8/R-S1 and the T13 zero-leakage suite — see spec §5.1.
//
// Real-Postgres test (uses "../../../db" to bypass the vitest db-stub alias —
// see vitest.config.ts).

import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import { db } from "../../../db";
import {
  workspaces,
  users,
  workspaceIntegrationKnowledge,
} from "@shared/schema";
import { paceKnowledgeScopeFilter } from "./scope-filter";
import { insertIntegrationKnowledge } from "./storage";

describe("paceKnowledgeScopeFilter", () => {
  let wsA: string, wsB: string, userA: string, userB: string;

  beforeEach(async () => {
    wsA = randomUUID();
    wsB = randomUUID();
    userA = randomUUID();
    userB = randomUUID();
    for (const id of [userA, userB]) {
      await db.insert(users).values({
        id,
        email: `${id}@t.com`,
        fullName: "T",
        status: "active",
      } as any);
    }
    for (const id of [wsA, wsB]) {
      await db.insert(workspaces).values({
        id,
        name: id,
        slug: `ws-${id.slice(-8)}`,
        plan: "pro",
      } as any);
    }
    // wsA: 1 workspace-scoped + 1 user-scoped (userA) + 1 user-scoped (userB)
    await insertIntegrationKnowledge({
      workspaceId: wsA,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "team",
      knowledgeValue: "v",
      source: "oauth_probe",
      confidence: "1.00",
      writtenByUserId: null,
    });
    await insertIntegrationKnowledge({
      workspaceId: wsA,
      integrationType: "linear",
      scopeKind: "user",
      scopeUserId: userA,
      knowledgeKey: "alias",
      knowledgeValue: "vA",
      source: "user_taught",
      confidence: "1.00",
      writtenByUserId: userA,
    });
    await insertIntegrationKnowledge({
      workspaceId: wsA,
      integrationType: "linear",
      scopeKind: "user",
      scopeUserId: userB,
      knowledgeKey: "alias",
      knowledgeValue: "vB",
      source: "user_taught",
      confidence: "1.00",
      writtenByUserId: userB,
    });
    // wsB: 1 workspace-scoped (must never leak to wsA queries)
    await insertIntegrationKnowledge({
      workspaceId: wsB,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "team",
      knowledgeValue: "wsB-secret",
      source: "oauth_probe",
      confidence: "1.00",
      writtenByUserId: null,
    });
  });

  it("userA viewing wsA sees workspace row + own user row, NOT userB's row", async () => {
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(paceKnowledgeScopeFilter({ workspaceId: wsA, currentUserId: userA }));
    expect(rows).toHaveLength(2);
    const vals = rows.map((r) => r.knowledgeValue).sort();
    expect(vals).toEqual(["v", "vA"]);
  });

  it("userB viewing wsA sees workspace row + own user row, NOT userA's", async () => {
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(paceKnowledgeScopeFilter({ workspaceId: wsA, currentUserId: userB }));
    expect(rows.map((r) => r.knowledgeValue).sort()).toEqual(["v", "vB"]);
  });

  it("userA viewing wsB sees ONLY wsB workspace rows (cross-tenant zero-leakage)", async () => {
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(paceKnowledgeScopeFilter({ workspaceId: wsB, currentUserId: userA }));
    expect(rows).toHaveLength(1);
    expect(rows[0].knowledgeValue).toBe("wsB-secret");
  });
});
