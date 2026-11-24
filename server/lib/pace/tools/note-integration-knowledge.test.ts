// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
// "../../../db" bypasses the vitest db-stub alias (which only matches the
// literal "../db" / "./db" strings) and resolves to the real server/db.ts.
import { db } from "../../../db";
import { workspaces, users, workspaceIntegrationKnowledge } from "@shared/schema";
import { eq } from "drizzle-orm";
import { noteIntegrationKnowledgeTool } from "./note-integration-knowledge";

describe("note_integration_knowledge tool", () => {
  let workspaceId: string;
  let userId: string;

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `${userId}@t.com`,
      fullName: "T",
      status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId,
      name: "T",
      slug: `t-${workspaceId.slice(-8)}`,
      plan: "pro",
    } as any);
  });

  it("Pace writes pace_learned (always workspace-scope)", async () => {
    const result = await noteIntegrationKnowledgeTool.handler(
      {
        integrationType: "linear",
        knowledgeKey: "list_labels_broken",
        knowledgeValue: "Use search_issues instead",
        source: "pace_learned",
      },
      {
        workspaceId,
        userId,
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId },
      } as any
    );

    expect(result.status).toBe("ok");
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, workspaceId));
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("pace_learned");
    expect(rows[0].scopeKind).toBe("workspace");
    expect(rows[0].confidence).toBe("0.70");
  });

  it("rejects pace_learned with explicit scope='user' (invariant from D6)", async () => {
    const result = await noteIntegrationKnowledgeTool.handler(
      {
        integrationType: "linear",
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "pace_learned",
        scope: "user",
      },
      {
        workspaceId,
        userId,
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId },
      } as any
    );

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.reason).toMatch(/pace_learned/i);
    }
  });

  it("user_taught accepts scope='user'", async () => {
    const result = await noteIntegrationKnowledgeTool.handler(
      {
        integrationType: "linear",
        knowledgeKey: "team_alias",
        knowledgeValue: "iOS Squad",
        source: "user_taught",
        scope: "user",
      },
      {
        workspaceId,
        userId,
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId },
      } as any
    );

    expect(result.status).toBe("ok");
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, workspaceId));
    expect(rows[0].scopeUserId).toBe(userId);
  });

  it("rejects oauth_probe writes from Pace (only R7 can write those)", async () => {
    const result = await noteIntegrationKnowledgeTool.handler(
      {
        integrationType: "linear",
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "oauth_probe",
      } as any,
      {
        workspaceId,
        userId,
        userRole: "owner",
        conversationId: "c1",
        auditActor: { userId },
      } as any
    );

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.reason).toMatch(/oauth_probe/i);
    }
  });
});
