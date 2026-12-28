import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { auditLogs, tasks } from "@shared/schema";
import { db } from "../../../server/db";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { getTierConfig } from "../billing/tier-config";
import { STATIC_SKILLS } from "./skills/registry";
import { runToolLoop } from "./tool-loop";
import { lockedToolNames, paceTools, paceToolSchemas } from "./tools";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../../server/db"));

let fx: TwoWorkspaceFixture;
beforeAll(async () => { fx = await seedTwoWorkspaces(); }, 30000);
afterAll(async () => { await fx?.cleanup(); });

// Run in the source tree and the actual public export. Script only the
// model's requests. The tool registry, dispatcher, writes and reads are real.
it.each([false, true])("saves one confirmed task through a model retry and reads it back (lazy %s)", async lazy => {
  const title = "Review handoff " + randomUUID();
  const input = { title, teamId: fx.a.teamId };
  const call = (name: string, args: object) => ({ type: "tool_use", id: randomUUID(), name, input: args });
  const steps = [
    ...(lazy ? [[call("load_skill", { skills: ["okr-strategy"] })]] : []),
    [call("create_task", input)],
    [call("create_task", { teamId: fx.a.teamId, title })],
    [call("list_tasks", { teamId: fx.a.teamId })],
  ];
  const create = vi.fn(async () => {
    const calls = steps.shift();
    return {
      content: calls ?? [{ type: "text", text: "Done." }],
      stop_reason: calls ? "tool_use" : "end_turn", usage: { input_tokens: 10, output_tokens: 5 },
    };
  });
  const locked = lockedToolNames(getTierConfig("free").features);
  const registry = paceTools.filter(t => !locked.has(t.name));
  const skills = STATIC_SKILLS.map(s => ({ ...s, toolNames: s.toolNames.filter(n => !locked.has(n)) }));
  const result = await runToolLoop({
    client: { messages: { create } } as any, model: "fixture", system: "",
    initialMessages: [{ role: "assistant", content: "Create " + title + "?" }, { role: "user", content: "Yes." }],
    tools: paceToolSchemas(registry), toolRegistry: registry,
    ctx: { workspaceId: fx.a.workspaceId, userId: fx.userId, userRole: "owner", conversationId: randomUUID(),
      auditActor: { userId: fx.userId }, skillRegistry: lazy ? skills : undefined },
  });
  expect(result.stopReason).toBe("end_turn");
  expect(result.toolCallsExecuted.filter(t => t.error)).toEqual([]);
  const saved = await db.select().from(tasks).where(eq(tasks.title, title));
  expect(saved).toHaveLength(1);
  expect(saved[0].workspaceId).toBe(fx.a.workspaceId);
  expect(await db.select().from(auditLogs).where(eq(auditLogs.entityId, saved[0].id))).toHaveLength(1);
  const created = result.toolCallsExecuted.find(call => call.name === "create_task")?.output as { key: string; taskId: string };
  expect(created).toMatchObject({ taskId: saved[0].id, key: expect.any(String) });
  expect(result.toolCallsExecuted.at(-1)?.output).toMatchObject({
    tasks: expect.arrayContaining([expect.objectContaining({ title, key: created.key })]),
  });
});
