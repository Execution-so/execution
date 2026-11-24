// Load .env before importing server/db so DATABASE_URL is populated.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
// "../../../db" bypasses the vitest db-stub alias to hit the real Postgres.
import { db } from "../../../db";
import { workspaces, users } from "@shared/schema";
import { insertIntegrationKnowledge } from "../knowledge/storage";
import { recallIntegrationKnowledgeTool } from "./recall-integration-knowledge";

describe("recall_integration_knowledge tool", () => {
  let workspaceId: string;
  let userA: string;
  let userB: string;

  beforeEach(async () => {
    workspaceId = randomUUID();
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
    await db.insert(workspaces).values({
      id: workspaceId,
      name: "T",
      slug: `t-${workspaceId.slice(-8)}`,
      plan: "pro",
    } as any);
    await insertIntegrationKnowledge({
      workspaceId,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "team",
      knowledgeValue: "Mobile team is iOS Squad",
      source: "oauth_probe",
      confidence: "1.00",
      writtenByUserId: null,
    });
    await insertIntegrationKnowledge({
      workspaceId,
      integrationType: "linear",
      scopeKind: "user",
      scopeUserId: userA,
      knowledgeKey: "preference",
      knowledgeValue: "userA prefers short reports",
      source: "user_taught",
      confidence: "1.00",
      writtenByUserId: userA,
    });
  });

  it("returns workspace + own user-scoped rows for userA", async () => {
    const result = await recallIntegrationKnowledgeTool.handler(
      { integrationType: "linear" },
      {
        workspaceId,
        userId: userA,
        userRole: "owner",
        conversationId: "c",
        auditActor: { userId: userA },
      } as any
    );
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.rows).toHaveLength(2);
    }
  });

  it("does NOT return userB's user-scoped rows for userA (zero-leakage)", async () => {
    const result = await recallIntegrationKnowledgeTool.handler(
      { integrationType: "linear" },
      {
        workspaceId,
        userId: userB,
        userRole: "editor",
        conversationId: "c",
        auditActor: { userId: userB },
      } as any
    );
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // userB sees only the workspace-scoped row, NOT userA's user-scoped row
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].knowledgeKey).toBe("team");
    }
  });

  it("orders by confidence × recency (highest first)", async () => {
    await insertIntegrationKnowledge({
      workspaceId,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "low_conf",
      knowledgeValue: "v",
      source: "pace_learned",
      confidence: "0.30",
      writtenByUserId: null,
    });
    const result = await recallIntegrationKnowledgeTool.handler(
      { integrationType: "linear" },
      {
        workspaceId,
        userId: userA,
        userRole: "owner",
        conversationId: "c",
        auditActor: { userId: userA },
      } as any
    );
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      const confidences = result.rows.map((r) => parseFloat(r.confidence));
      expect(confidences[0]).toBeGreaterThan(
        confidences[confidences.length - 1]
      );
    }
  });
});
