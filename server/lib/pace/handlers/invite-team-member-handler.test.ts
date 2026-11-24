import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/schema", () => ({
  users: { _table: "users", email: { _col: "email" } },
  userInvitations: { _table: "userInvitations" },
}));

// drizzle-orm.eq returns a comparable token so the `where` mock just stores it.
vi.mock("drizzle-orm", () => ({
  eq: (col: any, val: any) => ({ _eq: true, col, val }),
}));

let usersByEmail: Record<string, any>;
let workspaceMembersResult: any[];
let insertedInvitations: any[];
let insertResultRow: any;

vi.mock("../../../db", () => ({
  db: {
    select: () => ({
      from: (table: { _table: string }) => ({
        where: (whereClause: any) => ({
          limit: async () => {
            if (table._table === "users") {
              const email = whereClause.val;
              return usersByEmail[email] ? [usersByEmail[email]] : [];
            }
            return [];
          },
        }),
      }),
    }),
    insert: (table: { _table: string }) => ({
      values: (data: any) => {
        insertedInvitations.push({ table: table._table, values: data });
        return { returning: async () => [insertResultRow] };
      },
    }),
  },
}));

vi.mock("../../../storage", () => ({
  getWorkspaceMembers: vi.fn(async () => workspaceMembersResult),
  getWorkspace: vi.fn(async () => ({ id: "ws_1", name: "Acme" })),
  createAuditLog: vi.fn(async () => undefined),
}));

// The team lookup is scoped to the caller's workspace; the real-database proof
// is in write-tools.scoping.test.ts. Here every team is one of the workspace's.
vi.mock("../../teams/team-access", () => ({ isTeamInWorkspace: vi.fn(async () => true) }));

vi.mock("../../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_abc"),
  getInvitationExpiry: vi.fn(() => new Date("2026-06-30T00:00:00.000Z")),
}));

const { sendEmailMock, isEmailConfiguredMock } = vi.hoisted(() => ({
  sendEmailMock: vi.fn(async () => true),
  isEmailConfiguredMock: vi.fn(() => true),
}));
vi.mock("../../email", () => ({ sendEmail: sendEmailMock, isEmailConfigured: isEmailConfiguredMock }));
vi.mock("../../email-templates", () => ({
  renderInvitationEmail: vi.fn(() => "<p>email body</p>"),
}));

import { performInviteTeamMember } from "./invite-team-member-handler";
import * as storage from "../../../storage";

const ctx = {
  workspaceId: "ws_1",
  userId: "u_inviter",
  userRole: "admin",
  conversationId: "c_1",
  auditActor: { userId: "u_inviter" },
};

beforeEach(() => {
  vi.clearAllMocks();
  usersByEmail = {};
  workspaceMembersResult = [];
  insertedInvitations = [];
  insertResultRow = {
    id: "inv_1",
    workspaceId: "ws_1",
    email: "new@example.com",
    role: "editor",
    invitationToken: "tok_abc",
    teamAssignments: null,
  };
  sendEmailMock.mockClear();
  isEmailConfiguredMock.mockReturnValue(true);
});

describe("performInviteTeamMember", () => {
  it("creates an invitation row for a brand-new email (no team)", async () => {
    const result = await performInviteTeamMember(
      { email: "New@example.com" }, // case-insensitive
      ctx,
    );

    expect(result.status).toBe("invited");
    expect(result.invitationId).toBe("inv_1");
    expect(result.summary).toContain("new@example.com");
    expect(result.summary).toContain("editor"); // default role

    const insertRow = insertedInvitations[0];
    expect(insertRow.table).toBe("userInvitations");
    expect(insertRow.values).toMatchObject({
      workspaceId: "ws_1",
      email: "new@example.com",
      role: "editor",
      invitedByUserId: "u_inviter",
      invitationToken: "tok_abc",
      teamAssignments: null,
    });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(storage.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        userId: "u_inviter",
        action: "user_invited",
        metadata: expect.objectContaining({ email: "new@example.com", role: "editor" }),
      }),
    );
  });

  it("says the invitation was sent, and keeps the link out of the summary, when email works", async () => {
    const result = await performInviteTeamMember({ email: "new@example.com" }, ctx);

    expect(result.summary).toContain("Invitation sent to new@example.com");
    expect(result.summary).not.toContain("tok_abc");
    expect(sendEmailMock.mock.calls[0]![3]).toEqual({
      link: expect.stringContaining("/invitations/tok_abc"),
    });
  });

  it("hands back the invite link instead of claiming it was sent when the server has no email", async () => {
    isEmailConfiguredMock.mockReturnValue(false);

    const result = await performInviteTeamMember({ email: "new@example.com" }, ctx);

    expect(result.status).toBe("invited");
    expect(result.summary).not.toContain("Invitation sent");
    expect(result.summary).toContain("no email set up");
    expect(result.summary).toContain("/invitations/tok_abc");
  });

  it("returns already_member status when the user is already a workspace member", async () => {
    usersByEmail["existing@example.com"] = { id: "u_existing", email: "existing@example.com" };
    workspaceMembersResult = [{ user: { email: "existing@example.com" } }];

    const result = await performInviteTeamMember(
      { email: "Existing@example.com" },
      ctx,
    );

    expect(result.status).toBe("already_member");
    expect(result.summary).toContain("already a member");
    expect(insertedInvitations).toEqual([]);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(storage.createAuditLog).not.toHaveBeenCalled();
  });

  it("threads teamId into teamAssignments JSON when supplied", async () => {
    await performInviteTeamMember(
      { email: "new@example.com", role: "viewer", teamId: "team_eng" },
      ctx,
    );

    const insertRow = insertedInvitations[0];
    expect(insertRow.values.role).toBe("viewer");
    expect(insertRow.values.teamAssignments).toBe(
      JSON.stringify([{ teamId: "team_eng", role: "editor" }]),
    );
  });

  it("uses 'editor' as the default role when role is omitted", async () => {
    await performInviteTeamMember({ email: "x@example.com" }, ctx);
    expect(insertedInvitations[0].values.role).toBe("editor");
  });

  it("uses ctx.userFullName (then userEmail, then 'A teammate') for the email body", async () => {
    const tpl = await import("../../email-templates");
    await performInviteTeamMember(
      { email: "x@example.com" },
      { ...ctx, userFullName: "Sohaib Thiab" },
    );
    expect(tpl.renderInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ inviterName: "Sohaib Thiab" }),
    );

    (tpl.renderInvitationEmail as any).mockClear();
    insertedInvitations = [];
    await performInviteTeamMember(
      { email: "y@example.com" },
      { ...ctx, userEmail: "sohaib@x.com" },
    );
    expect(tpl.renderInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ inviterName: "sohaib@x.com" }),
    );

    (tpl.renderInvitationEmail as any).mockClear();
    insertedInvitations = [];
    await performInviteTeamMember({ email: "z@example.com" }, ctx);
    expect(tpl.renderInvitationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ inviterName: "A teammate" }),
    );
  });

  it("still resolves and audits even when getWorkspace returns undefined", async () => {
    (storage.getWorkspace as any).mockResolvedValueOnce(undefined);
    await performInviteTeamMember({ email: "x@example.com" }, ctx);
    expect(sendEmailMock).toHaveBeenCalled();
    expect(storage.createAuditLog).toHaveBeenCalled();
  });
});
