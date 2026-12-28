/**
 * A proposed agent action tells the workspace's owners and admins, in the app
 * and by email, each as their preference says. Real database (the recipients
 * and their preferences are the point); email is a spy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "crypto";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));
const sendEmail = vi.hoisted(() => vi.fn(async () => ({ id: "m" })));
vi.mock("../email", () => ({ sendEmail }));

import { db } from "../../db";
import { notificationPreferences, notifications, users, workspaceMembers, workspaces } from "@shared/schema";
import { eq, inArray } from "drizzle-orm";
import { createAgentAction } from "../../storage";

const ws = randomUUID();
const freeWs = randomUUID();
const ids = { owner: randomUUID(), admin: randomUUID(), editor: randomUUID(), viewer: randomUUID(), mutedAdmin: randomUUID(), agent: randomUUID() };
const all = Object.values(ids);

beforeAll(async () => {
  await db.insert(workspaces).values([
    { id: ws, name: "Proposals Co", slug: `proposals-${ws.slice(0, 8)}`, subscriptionTier: "pro", plan: "pro" },
    { id: freeWs, name: "Free Co", slug: `free-${freeWs.slice(0, 8)}`, subscriptionTier: "free", plan: "free" },
  ]);
  await db.insert(users).values(
    all.map((id) => ({
      id,
      email: `${id}@example.test`,
      fullName: id === ids.agent ? "Claude Code" : `User ${id.slice(0, 4)}`,
      kind: id === ids.agent ? ("agent" as const) : ("person" as const),
      status: "active" as const,
    })),
  );
  await db.insert(workspaceMembers).values([
    { workspaceId: ws, userId: ids.owner, role: "owner" as const },
    { workspaceId: ws, userId: ids.admin, role: "admin" as const },
    // A person's inviter is not their sponsor: the viewer here must never be told.
    { workspaceId: ws, userId: ids.editor, role: "editor" as const, invitedByUserId: ids.viewer },
    { workspaceId: ws, userId: ids.viewer, role: "viewer" as const },
    { workspaceId: ws, userId: ids.mutedAdmin, role: "admin" as const },
    // An agent member the editor added: the editor is its sponsor.
    { workspaceId: ws, userId: ids.agent, role: "editor" as const, invitedByUserId: ids.editor },
    { workspaceId: freeWs, userId: ids.owner, role: "owner" as const },
  ]);
  await db.insert(notificationPreferences).values({
    userId: ids.mutedAdmin,
    notificationType: "agent_action_proposed",
    emailEnabled: false,
    inAppEnabled: false,
  });
});

beforeEach(() => sendEmail.mockClear());

afterAll(async () => {
  await db.delete(workspaces).where(inArray(workspaces.id, [ws, freeWs]));
  await db.delete(notificationPreferences).where(inArray(notificationPreferences.userId, all));
  await db.delete(users).where(inArray(users.id, all));
});

const noticesFor = async (actionId: string) =>
  (await db.select().from(notifications).where(eq(notifications.relatedEntityId, actionId))).map((n) => n.userId).sort();
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("a proposed agent action", () => {
  // fails_when=a proposal tells nobody, tells an editor or viewer, tells the
  // person who asked Pace, or ignores a muted preference
  it("tells the owners and admins, not the person who asked, as their preferences say", async () => {
    const action = await createAgentAction({
      workspaceId: ws,
      expiresAt: new Date(Date.now() + 86_400_000),
      initiatedByUserId: ids.editor,
      actionType: "jira_create_issues",
      actionPayload: { projectKey: "OPS", issues: [{ summary: "x" }] },
    });

    expect(await noticesFor(action.id)).toEqual([ids.owner, ids.admin].sort());
    const [row] = await db.select().from(notifications).where(eq(notifications.relatedEntityId, action.id)).limit(1);
    expect(row).toMatchObject({ type: "agent_action_proposed", relatedEntityType: "agent_action", title: "Pace proposed Jira issues" });
    // The mail goes out after the proposal returns: wait for both, so none
    // lands in the next test.
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2));
    expect(sendEmail.mock.calls.map((c) => c[0]).sort()).toEqual([`${ids.owner}@example.test`, `${ids.admin}@example.test`].sort());
  });

  // fails_when=an agent's proposal reads as Pace's, or its sponsor (an editor) is not told
  it("names the agent that proposed it and tells its sponsor too", async () => {
    const action = await createAgentAction({
      workspaceId: ws,
      expiresAt: new Date(Date.now() + 86_400_000),
      initiatedByUserId: ids.agent,
      actionType: "auto_checkin",
      actionPayload: { keyResultId: "kr", currentValue: 3 },
    });
    expect(await noticesFor(action.id)).toEqual([ids.owner, ids.admin, ids.editor].sort());
    const [row] = await db.select().from(notifications).where(eq(notifications.relatedEntityId, action.id)).limit(1);
    expect(row.title).toBe("Claude Code proposed an automatic check-in");
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(3));
    expect(sendEmail.mock.calls.map((c) => c[1])).toEqual(Array(3).fill("Claude Code proposed an automatic check-in"));
    // sendEmail takes the render promise and awaits it.
    expect(await (sendEmail.mock.calls[0] as unknown[])[2]).toContain("Claude Code proposed");
  });

  // fails_when=an admin who asked Pace is told about their own proposal
  it("leaves out an owner or admin who asked for it", async () => {
    const action = await createAgentAction({
      workspaceId: ws,
      expiresAt: new Date(Date.now() + 86_400_000),
      initiatedByUserId: ids.owner,
      actionType: "slack_send_message",
      actionPayload: { channel: "#ops", text: "hi" },
    });
    expect(await noticesFor(action.id)).toEqual([ids.admin]);
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
  });

  // fails_when=a workspace with no Activity page (Free, self-hosted) gets a
  // notice that links to one
  it("says nothing in a workspace without agent actions", async () => {
    const action = await createAgentAction({
      workspaceId: freeWs,
      expiresAt: new Date(Date.now() + 86_400_000),
      initiatedByUserId: ids.editor,
      actionType: "auto_checkin",
      actionPayload: { currentValue: 3 },
    });
    expect(await noticesFor(action.id)).toEqual([]);
    await settle();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  // fails_when=a nightly card, which owners already get on Momentum, is
  // announced a second time
  it("says nothing for a nightly card", async () => {
    const action = await createAgentAction({
      workspaceId: ws,
      expiresAt: new Date(Date.now() + 86_400_000),
      initiatedByUserId: ids.editor,
      actionType: "auto_checkin",
      actionPayload: { source: "nightly_cycle", currentValue: 3 },
    });
    expect(await noticesFor(action.id)).toEqual([]);
    await settle();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
