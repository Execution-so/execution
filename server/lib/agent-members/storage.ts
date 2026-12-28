/**
 * Agent members (decision 0015): an outside agent such as Claude Code joins a
 * workspace as a users row of kind agent, with an editor membership, one team
 * and its own key. It never signs in; its key acts as it.
 */
import { randomUUID } from "crypto";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../../db";
import {
  auditLogs,
  teams,
  userTeamRoles,
  users,
  workspaceApiKeys,
  workspaceMembers,
  workspaces,
} from "@shared/schema";
import { getTierConfig, type SubscriptionTier } from "../billing/tier-config";
import { newApiKey } from "../control-plane/new-api-key";

export class AgentMemberLimitError extends Error {
  constructor(public limit: number) {
    super("Agent member limit reached");
  }
}

/** The address of an agent member. `.invalid` never routes (RFC 2606); sendEmail drops it. */
export const agentEmail = (id: string) => `agent-${id}@agents.invalid`;

/** Not found, removed, a person, or in another workspace: callers answer 404 either way. */
export class AgentMemberNotFoundError extends Error {}
export class AgentRemovedError extends Error {}
/** The name is Pace's or a person member's: the agent's proposals would read as theirs. */
export class AgentNameTakenError extends Error {}

type Executor = Pick<typeof db, "insert" | "select" | "update">;

async function insertKey(tx: Executor, workspaceId: string, agentUserId: string, name: string, byUserId: string) {
  const { rawKey, keyPrefix, keyHash } = newApiKey();
  const [key] = await tx
    .insert(workspaceApiKeys)
    .values({ workspaceId, agentUserId, name, keyPrefix, keyHash, createdByUserId: byUserId })
    .returning({ id: workspaceApiKeys.id });
  return { keyId: key.id, rawKey };
}

/**
 * The active agent's row in this workspace, locked until the transaction ends
 * so two regenerates or removes run one after the other. Anything else is not found.
 */
async function lockActiveAgent(tx: Executor, workspaceId: string, agentUserId: string) {
  const [row] = await tx
    .select({ id: users.id, fullName: users.fullName })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, agentUserId),
      eq(users.kind, "agent"),
      eq(users.status, "active"),
    ))
    .limit(1)
    .for("update", { of: users });
  if (!row) throw new AgentMemberNotFoundError();
  return row;
}

/** In the caller's transaction: a failed audit write rolls the change back, so no key is made and lost. */
async function audit(tx: Executor, workspaceId: string, userId: string, action: string, entityId: string, metadata?: object) {
  await tx.insert(auditLogs).values({ workspaceId, userId, action, entityType: "user", entityId, metadata });
}

async function revokeKeys(tx: Executor, workspaceId: string, agentUserId: string, byUserId: string) {
  await tx
    .update(workspaceApiKeys)
    .set({ revokedAt: new Date(), revokedByUserId: byUserId, updatedAt: new Date() })
    .where(and(
      eq(workspaceApiKeys.workspaceId, workspaceId),
      eq(workspaceApiKeys.agentUserId, agentUserId),
      isNull(workspaceApiKeys.revokedAt),
    ));
}

export async function countActiveAgentMembers(tx: Executor, workspaceId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(users.kind, "agent"),
      eq(users.status, "active"),
    ));
  return row?.n ?? 0;
}

/**
 * Adds an agent member and returns its key once. Refuses over the tier's
 * limit; the workspace row is locked so two adds cannot both pass the count.
 */
export async function createAgentMember(
  workspaceId: string,
  input: { name: string; teamId: string; sponsorUserId: string },
): Promise<{ agentUserId: string; keyId: string; rawKey: string }> {
  return db.transaction(async (tx) => {
    const [ws] = await tx
      .select({ tier: workspaces.subscriptionTier })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      // Serializes two adds without holding up inserts that reference the workspace.
      .for("no key update");
    if (!ws) throw new AgentMemberNotFoundError();

    const [team] = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.id, input.teamId), eq(teams.workspaceId, workspaceId)))
      .limit(1);
    if (!team) throw new AgentMemberNotFoundError();

    // Notices say "<name> proposed": an agent must not borrow Pace's name or a member's.
    const name = input.name.trim().toLowerCase();
    const [person] = name === "pace" ? [{ id: "pace" }] : await tx
      .select({ id: users.id })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(users.kind, "person"),
        sql`lower(trim(${users.fullName})) = ${name}`,
      ))
      .limit(1);
    if (person) throw new AgentNameTakenError();

    const limit = getTierConfig((ws.tier ?? "free") as SubscriptionTier).maxAgentMembers;
    if (limit !== -1 && (await countActiveAgentMembers(tx, workspaceId)) >= limit) {
      throw new AgentMemberLimitError(limit);
    }

    const agentUserId = randomUUID();
    await tx.insert(users).values({
      id: agentUserId,
      email: agentEmail(agentUserId),
      fullName: input.name,
      kind: "agent",
      status: "active",
    });
    await tx.insert(workspaceMembers).values({
      workspaceId,
      userId: agentUserId,
      role: "editor",
      invitedByUserId: input.sponsorUserId,
      joinedAt: new Date(),
    });
    await tx.insert(userTeamRoles).values({ userId: agentUserId, teamId: team.id, role: "editor", isPrimaryTeam: true });
    const key = await insertKey(tx, workspaceId, agentUserId, input.name, input.sponsorUserId);
    await audit(tx, workspaceId, input.sponsorUserId, "agent_member.created", agentUserId, { name: input.name, teamId: input.teamId });
    return { agentUserId, ...key };
  });
}

/** Revokes the agent's key and returns a new one, once. */
export async function regenerateAgentKey(
  workspaceId: string,
  agentUserId: string,
  byUserId: string,
): Promise<{ keyId: string; rawKey: string }> {
  return db.transaction(async (tx) => {
    const agent = await lockActiveAgent(tx, workspaceId, agentUserId);
    await revokeKeys(tx, workspaceId, agentUserId, byUserId);
    const key = await insertKey(tx, workspaceId, agentUserId, agent.fullName, byUserId);
    await audit(tx, workspaceId, byUserId, "agent_member.key_regenerated", agentUserId);
    return key;
  });
}

/**
 * Suspends the agent and revokes its key. Its tasks stay assigned to it, so
 * their history still names it (Sohaib, 2026-12-02).
 */
export async function removeAgentMember(workspaceId: string, agentUserId: string, byUserId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockActiveAgent(tx, workspaceId, agentUserId);
    await tx.update(users).set({ status: "suspended", updatedAt: new Date() }).where(eq(users.id, agentUserId));
    await revokeKeys(tx, workspaceId, agentUserId, byUserId);
    await audit(tx, workspaceId, byUserId, "agent_member.removed", agentUserId);
  });
}

/**
 * In an agent's write transaction: the agent must still be an active member
 * above viewer. Its user and membership rows stay share-locked until the write
 * commits, so a removal or demotion waits for the write, and a write that waited
 * on one re-reads the rows and fails.
 */
export async function lockAgentForWrite(tx: Executor, workspaceId: string, agentUserId: string): Promise<void> {
  const [row] = await tx
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, agentUserId),
      eq(users.kind, "agent"),
      eq(users.status, "active"),
    ))
    .limit(1)
    .for("share", { of: [users, workspaceMembers] });
  if (!row || row.role === "viewer") throw new AgentRemovedError();
}

/** Active agent members of the workspace, oldest first, for Settings. Removed ones are left out. */
export async function listAgentMembers(workspaceId: string, limit: number, offset: number) {
  const sponsor = alias(users, "sponsor");
  const active = and(eq(workspaceMembers.workspaceId, workspaceId), eq(users.kind, "agent"), eq(users.status, "active"));
  const [{ total }] = await db
    .select({ total: count() })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(active);
  const rows = await db
    .select({
      userId: users.id,
      name: users.fullName,
      teamId: teams.id,
      teamName: teams.name,
      sponsorName: sponsor.fullName,
      // Every key the agent had, revoked ones too: when it last reached the server at all.
      lastUsedAt: sql<string | null>`(select max(k.last_used_at) from ${workspaceApiKeys} k where k.agent_user_id = ${users.id} and k.workspace_id = ${workspaceId})`,
      addedAt: workspaceMembers.joinedAt,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .leftJoin(userTeamRoles, and(eq(userTeamRoles.userId, users.id), eq(userTeamRoles.isPrimaryTeam, true)))
    .leftJoin(teams, and(eq(teams.id, userTeamRoles.teamId), eq(teams.workspaceId, workspaceId)))
    .leftJoin(sponsor, eq(sponsor.id, workspaceMembers.invitedByUserId))
    .where(active)
    .orderBy(asc(workspaceMembers.joinedAt), asc(users.id))
    .limit(limit)
    .offset(offset);
  return {
    total,
    items: rows.map((r) => ({
      ...r,
      // A raw subquery comes back as a string, whatever the sql<> type says.
      lastUsedAt: r.lastUsedAt ? new Date(r.lastUsedAt).toISOString() : null,
      addedAt: (r.addedAt ?? new Date(0)).toISOString(),
    })),
  };
}

/** The role of an active agent member in this workspace, or null (removed, a person, or elsewhere). */
export async function activeAgentRole(workspaceId: string, agentUserId: string) {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, agentUserId),
      eq(users.kind, "agent"),
      eq(users.status, "active"),
    ))
    .limit(1);
  return row?.role ?? null;
}
