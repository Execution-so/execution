// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
// "../../../db" bypasses the vitest db-stub alias (which only matches the
// literal "../db" / "./db" strings) and resolves to the real server/db.ts.
// See vitest.config.ts for the long-form explanation.
import { db } from "../../../db";
import { workspaces, users, workspaceIntegrationKnowledge } from "@shared/schema";
import { eq } from "drizzle-orm";
import { insertIntegrationKnowledge } from "./storage";
import { recallKnowledgeAcrossIntegrations } from "./recall-knowledge";

describe("insertIntegrationKnowledge", () => {
  let workspaceId: string;
  let userId: string;

  beforeEach(async () => {
    workspaceId = randomUUID();
    userId = randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `${randomUUID()}@test.com`,
      fullName: "Test User",
      status: "active",
    } as any);
    await db.insert(workspaces).values({
      id: workspaceId,
      name: "T",
      slug: `t-${workspaceId.slice(-8)}`,
      plan: "pro",
    } as any);
  });

  it("accepts oauth_probe writes with scope=workspace", async () => {
    await insertIntegrationKnowledge({
      workspaceId,
      integrationType: "linear",
      scopeKind: "workspace",
      knowledgeKey: "team_ids",
      knowledgeValue: '["T-1"]',
      source: "oauth_probe",
      confidence: "1.00",
      writtenByUserId: null,
    });
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, workspaceId));
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("oauth_probe");
  });

  it("REJECTS oauth_probe with scope=user (invariant)", async () => {
    await expect(
      insertIntegrationKnowledge({
        workspaceId,
        integrationType: "linear",
        scopeKind: "user",
        scopeUserId: userId,
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "oauth_probe",
        confidence: "1.00",
        writtenByUserId: null,
      })
    ).rejects.toThrow(/oauth_probe.*workspace/i);
  });

  it("REJECTS pace_learned with scope=user (v1 only allows workspace)", async () => {
    await expect(
      insertIntegrationKnowledge({
        workspaceId,
        integrationType: "jira",
        scopeKind: "user",
        scopeUserId: userId,
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "pace_learned",
        confidence: "0.70",
        writtenByUserId: null,
      })
    ).rejects.toThrow(/pace_learned.*workspace/i);
  });

  it("ACCEPTS user_taught with scope=user + scopeUserId", async () => {
    await insertIntegrationKnowledge({
      workspaceId,
      integrationType: "linear",
      scopeKind: "user",
      scopeUserId: userId,
      knowledgeKey: "alias_for_mobile_team",
      knowledgeValue: "iOS Squad",
      source: "user_taught",
      confidence: "1.00",
      writtenByUserId: userId,
    });
    const rows = await db
      .select()
      .from(workspaceIntegrationKnowledge)
      .where(eq(workspaceIntegrationKnowledge.workspaceId, workspaceId));
    expect(rows).toHaveLength(1);
    expect(rows[0].scopeKind).toBe("user");
    expect(rows[0].scopeUserId).toBe(userId);
  });

  it("REJECTS scope=user without scopeUserId (invariant)", async () => {
    await expect(
      insertIntegrationKnowledge({
        workspaceId,
        integrationType: "linear",
        scopeKind: "user",
        scopeUserId: null,
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "user_taught",
        confidence: "1.00",
        writtenByUserId: userId,
      })
    ).rejects.toThrow(/scopeUserId.*required/i);
  });

  it("REJECTS scope=workspace WITH scopeUserId set (invariant)", async () => {
    await expect(
      insertIntegrationKnowledge({
        workspaceId,
        integrationType: "linear",
        scopeKind: "workspace",
        scopeUserId: userId,
        knowledgeKey: "k",
        knowledgeValue: "v",
        source: "oauth_probe",
        confidence: "1.00",
        writtenByUserId: null,
      })
    ).rejects.toThrow(/scopeUserId.*workspace/i);
  });
});

describe("recallKnowledgeAcrossIntegrations (F1a injection)", () => {
  it("returns rows from every integration the caller may see, archived and other users' rows excluded, capped by limit", async () => {
    const workspaceId = randomUUID();
    const me = randomUUID();
    const other = randomUUID();
    for (const id of [me, other]) {
      await db.insert(users).values({ id, email: `${randomUUID()}@test.com`, fullName: "T", status: "active" } as any);
    }
    await db.insert(workspaces).values({ id: workspaceId, name: "T", slug: `t-${workspaceId.slice(-8)}` } as any);
    await insertIntegrationKnowledge({ workspaceId, integrationType: "linear", scopeKind: "workspace", knowledgeKey: "default_team", knowledgeValue: "Growth", source: "oauth_probe", confidence: "1.00", writtenByUserId: null });
    await insertIntegrationKnowledge({ workspaceId, integrationType: "jira", scopeKind: "workspace", knowledgeKey: "sprint_length_days", knowledgeValue: "14", source: "oauth_probe", confidence: "1.00", writtenByUserId: null });
    await insertIntegrationKnowledge({ workspaceId, integrationType: "slack", scopeKind: "user", scopeUserId: other, knowledgeKey: "my_channel", knowledgeValue: "#other", source: "user_taught", confidence: "0.70", writtenByUserId: other });
    await insertIntegrationKnowledge({ workspaceId, integrationType: "github", scopeKind: "workspace", knowledgeKey: "dead", knowledgeValue: "x", source: "pace_learned", confidence: "1.00", writtenByUserId: null });
    await db.update(workspaceIntegrationKnowledge).set({ isArchived: true }).where(eq(workspaceIntegrationKnowledge.knowledgeKey, "dead"));

    const rows = await recallKnowledgeAcrossIntegrations({ workspaceId, userId: me, limit: 10 });
    expect(rows.map((r) => `${r.integrationType}:${r.knowledgeKey}`).sort()).toEqual(["jira:sprint_length_days", "linear:default_team"]);

    const one = await recallKnowledgeAcrossIntegrations({ workspaceId, userId: me, limit: 1 });
    expect(one).toHaveLength(1);
  });
});
