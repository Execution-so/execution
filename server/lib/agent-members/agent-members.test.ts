/**
 * Agent members (decision 0015, plan PR 1). Real database: the users,
 * membership and key rows, and the key middleware that reads them, are the
 * point. Mail is a spy, so nothing leaves the machine.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));
vi.mock("../../middleware/rate-limit", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { loginLimiter: pass, loginEmailLimiter: pass, signupLimiter: pass, passwordResetLimiter: pass, passwordResetEmailLimiter: pass, tokenSubmitLimiter: pass };
});
const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn(async () => null) }));
vi.mock("../email", async (orig) => ({ ...(await orig<typeof import("../email")>()), sendEmail }));

import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../../db";
import { magicLinks, users, workspaceApiKeys, workspaceMembers, workspaces } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { requireApiKey } from "../../middleware/api-key-auth";
import { controlPlaneRateLimiter } from "../control-plane/rate-limiter";
import authRouter from "../../routes/auth";
import { countWorkspaceMembers } from "../../storage";
import {
  AgentMemberLimitError,
  AgentMemberNotFoundError,
  agentEmail,
  createAgentMember,
  regenerateAgentKey,
  removeAgentMember,
} from "./storage";

let fx: TwoWorkspaceFixture;
const agentIds: string[] = [];

/** One route behind the key middleware that answers with who the key acts as. */
const keyApp = express().get("/who", requireApiKey, controlPlaneRateLimiter, (req, res) => {
  res.json({ workspaceId: req.workspaceId, agentUserId: req.agentUserId ?? null, role: req.workspaceRole ?? null });
});
const who = (key: string) => request(keyApp).get("/who").set("Authorization", `Bearer ${key}`);

async function add(workspaceId: string, teamId: string, name = "Claude Code") {
  const created = await createAgentMember(workspaceId, { name, teamId, sponsorUserId: fx.userId });
  agentIds.push(created.agentUserId);
  return created;
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  const [person] = await db.select({ email: users.email }).from(users).where(eq(users.id, fx.outsiderUserId));
  await db.delete(magicLinks).where(eq(magicLinks.email, person.email));
  await fx.cleanup();
  if (agentIds.length) await db.delete(users).where(inArray(users.id, agentIds));
});

describe("createAgentMember", () => {
  // protects=decision 0015's agent identity; fails_when=an agent row can receive mail or sign in with a password
  it("makes an active agent row with an .invalid address and no password", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    const [row] = await db.select().from(users).where(eq(users.id, agentUserId));
    expect(row).toMatchObject({ kind: "agent", status: "active", passwordHash: null, email: agentEmail(agentUserId) });
  });

  // protects=Free's one agent (Sohaib, 2026-12-02); fails_when=a Free workspace gets a second active agent
  it("refuses a second agent on Free and allows one again after a removal", async () => {
    await db.update(workspaces).set({ subscriptionTier: "free", plan: "free" }).where(eq(workspaces.id, fx.b.workspaceId));
    try {
      const first = await add(fx.b.workspaceId, fx.b.teamId);
      await expect(add(fx.b.workspaceId, fx.b.teamId, "Codex")).rejects.toBeInstanceOf(AgentMemberLimitError);
      await removeAgentMember(fx.b.workspaceId, first.agentUserId, fx.userId);
      await add(fx.b.workspaceId, fx.b.teamId, "Codex");
    } finally {
      await db.update(workspaces).set({ subscriptionTier: "pro_plus", plan: "pro_plus" }).where(eq(workspaces.id, fx.b.workspaceId));
    }
  });

  // protects=pitfall 4; fails_when=an agent joins a team of another workspace
  it("refuses a team from another workspace", async () => {
    await expect(add(fx.a.workspaceId, fx.b.teamId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
  });
});

describe("an agent's key", () => {
  // protects=the key acts as the agent, as an editor of its own workspace only
  it("acts as the agent in its workspace", async () => {
    const { agentUserId, rawKey } = await add(fx.a.workspaceId, fx.a.teamId);
    const res = await who(rawKey);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ workspaceId: fx.a.workspaceId, agentUserId, role: "editor" });
  });

  // fails_when=a removed agent's key still works
  it("stops working when the agent is removed", async () => {
    const { agentUserId, rawKey } = await add(fx.a.workspaceId, fx.a.teamId);
    await removeAgentMember(fx.a.workspaceId, agentUserId, fx.userId);
    expect((await who(rawKey)).status).toBe(401);
  });

  // fails_when=an agent is suspended some other way and its unrevoked key still acts
  it("is refused while the agent is not active, even unrevoked", async () => {
    const { agentUserId, rawKey } = await add(fx.a.workspaceId, fx.a.teamId);
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, agentUserId));
    expect((await who(rawKey)).status).toBe(401);
  });

  // fails_when=an agent key pointed at a person, or at an agent of another workspace, acts as them
  it("is refused when its agent is not an agent member of the key's workspace", async () => {
    const { agentUserId } = await add(fx.b.workspaceId, fx.b.teamId);
    const { rawKey, keyId } = await add(fx.a.workspaceId, fx.a.teamId);
    await db.update(workspaceApiKeys).set({ agentUserId }).where(eq(workspaceApiKeys.id, keyId));
    expect((await who(rawKey)).status).toBe(401);
  });

  // fails_when=regenerating leaves the old key working
  it("is replaced on regenerate: the old key fails, the new one acts", async () => {
    const { agentUserId, rawKey } = await add(fx.a.workspaceId, fx.a.teamId);
    const fresh = await regenerateAgentKey(fx.a.workspaceId, agentUserId, fx.userId);
    expect((await who(rawKey)).status).toBe(401);
    expect((await who(fresh.rawKey)).body.agentUserId).toBe(agentUserId);
  });

  // protects=pitfall 23: an agent id from another workspace reads as missing
  it("cannot be regenerated or removed from another workspace", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    await expect(regenerateAgentKey(fx.b.workspaceId, agentUserId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
    await expect(removeAgentMember(fx.b.workspaceId, agentUserId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
  });
});

describe("agent lifecycle", () => {
  const liveKeys = (agentUserId: string) =>
    db.$count(workspaceApiKeys, and(eq(workspaceApiKeys.agentUserId, agentUserId), isNull(workspaceApiKeys.revokedAt)));

  // fails_when=two regenerates at once (a double click) leave the agent two live keys
  it("leaves one live key after two regenerates at once", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    await Promise.all([
      regenerateAgentKey(fx.a.workspaceId, agentUserId, fx.userId),
      regenerateAgentKey(fx.a.workspaceId, agentUserId, fx.userId),
    ]);
    expect(await liveKeys(agentUserId)).toBe(1);
  });

  // protects=spec D1, agents are editors; fails_when=a members row promoted to admin gives the key admin
  it("acts as an editor even when its membership says admin", async () => {
    const { agentUserId, rawKey } = await add(fx.a.workspaceId, fx.a.teamId);
    await db.update(workspaceMembers).set({ role: "admin" }).where(eq(workspaceMembers.userId, agentUserId));
    expect((await who(rawKey)).body.role).toBe("editor");
  });

  // protects=spec D7 people counts; fails_when=adding an agent ticks the "invite a teammate" activation step
  it("is not counted as a workspace member", async () => {
    const before = await countWorkspaceMembers(fx.a.workspaceId);
    await add(fx.a.workspaceId, fx.a.teamId);
    expect(await countWorkspaceMembers(fx.a.workspaceId)).toBe(before);
  });

  // fails_when=remove reaches a person and suspends their account in every workspace
  it("never removes a person", async () => {
    const [before] = await db.select({ status: users.status }).from(users).where(eq(users.id, fx.userId));
    await expect(removeAgentMember(fx.a.workspaceId, fx.userId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
    await expect(regenerateAgentKey(fx.a.workspaceId, fx.userId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
    const [after] = await db.select({ status: users.status }).from(users).where(eq(users.id, fx.userId));
    expect(after.status).toBe(before.status);
  });

  // fails_when=a removed agent gets a new live key, or a second remove writes again
  it("treats a removed agent as gone: no regenerate, no second remove", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    await removeAgentMember(fx.a.workspaceId, agentUserId, fx.userId);
    await expect(regenerateAgentKey(fx.a.workspaceId, agentUserId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
    await expect(removeAgentMember(fx.a.workspaceId, agentUserId, fx.userId)).rejects.toBeInstanceOf(AgentMemberNotFoundError);
    expect(await liveKeys(agentUserId)).toBe(0);
  });
});

describe("signing in as an agent", () => {
  const authApp = express().use(express.json()).use("/api/auth", authRouter);

  // fails_when=an agent row can be signed in to with a password
  it("refuses a password login", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    const res = await request(authApp).post("/api/auth/login").send({ email: agentEmail(agentUserId), password: "anything-at-all" });
    expect(res.status).toBe(401);
  });

  // fails_when=forgot password makes a reset link for an agent (it would print to the log with no email set up)
  it("makes no reset link for an agent", async () => {
    const { agentUserId } = await add(fx.a.workspaceId, fx.a.teamId);
    const email = agentEmail(agentUserId);
    const [person] = await db.select({ email: users.email }).from(users).where(eq(users.id, fx.outsiderUserId));
    expect((await request(authApp).post("/api/auth/forgot-password").send({ email })).status).toBe(200);
    expect((await request(authApp).post("/api/auth/forgot-password").send({ email: person.email })).status).toBe(200);
    // The route answers before its work: the person's link appearing is the control that the work ran.
    for (let i = 0; i < 30 && (await db.$count(magicLinks, eq(magicLinks.email, person.email))) === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(await db.$count(magicLinks, eq(magicLinks.email, person.email))).toBe(1);
    expect(await db.$count(magicLinks, eq(magicLinks.email, email))).toBe(0);
    expect(sendEmail).not.toHaveBeenCalledWith(email, expect.anything(), expect.anything(), expect.anything());
  });
});
