// F2 (2026-10-14): the knowledge count behind the WHAT PACE REMEMBERS omission
// marker must use the same scope as the reads, or a private row would be
// counted for a user who can never recall it.
//
// Real-Postgres test (uses "../../../db" to bypass the vitest db-stub alias).

import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import { db } from "../../../db";
import { workspaces, users } from "@shared/schema";
import { insertIntegrationKnowledge } from "./storage";
import { countKnowledgeByIntegration } from "./recall-knowledge";

describe("countKnowledgeByIntegration", () => {
  let ws: string, other: string, userA: string, userB: string;

  beforeEach(async () => {
    [ws, other, userA, userB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const id of [userA, userB]) {
      await db.insert(users).values({ id, email: `${id}@t.com`, fullName: "T", status: "active" } as any);
    }
    for (const id of [ws, other]) {
      await db.insert(workspaces).values({ id, name: id, slug: `ws-${id.slice(-8)}`, plan: "pro" } as any);
    }
    const row = (workspaceId: string, integrationType: string, knowledgeKey: string, scopeUserId?: string) =>
      insertIntegrationKnowledge({
        workspaceId,
        integrationType,
        scopeKind: scopeUserId ? "user" : "workspace",
        ...(scopeUserId ? { scopeUserId } : {}),
        knowledgeKey,
        knowledgeValue: "v",
        source: scopeUserId ? "user_taught" : "oauth_probe",
        confidence: "1.00",
        writtenByUserId: scopeUserId ?? null,
      } as any);
    await row(ws, "notion", "db_1");
    await row(ws, "notion", "db_2");
    await row(ws, "notion", "db_private", userB);
    await row(ws, "posthog", "project");
    await row(other, "notion", "db_other");
  });

  it("counts per integration under the read scope: own workspace, no other user's private rows", async () => {
    expect(await countKnowledgeByIntegration({ workspaceId: ws, userId: userA })).toEqual({ notion: 2, posthog: 1 });
    expect(await countKnowledgeByIntegration({ workspaceId: ws, userId: userB })).toEqual({ notion: 3, posthog: 1 });
  });
});
