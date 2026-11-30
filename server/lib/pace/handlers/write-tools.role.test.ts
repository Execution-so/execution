/**
 * Pace's chat routes take any workspace member, so every tool that writes
 * directly asks for the role its REST route asks for (requireEditor, or
 * requireAdmin for invitations). The check is the first thing each handler
 * does: nothing here reaches the database, and a handler that skipped the
 * check would fail these cases on the database stub instead of the refusal.
 */
import { describe, it, expect } from "vitest";
import { hasWorkspaceRole, VIEW_ONLY_REFUSAL } from "../../teams/workspace-role";
import { performCreateOkr } from "./create-okr-handler";
import { performCreateInitiative } from "./create-initiative-handler";
import { performUpdateOkrStatus } from "./update-okr-status-handler";
import { performInviteTeamMember } from "./invite-team-member-handler";
import { performCaptureDecision } from "./capture-decision-handler";
import { performCreateTask } from "./create-task-handler";
import { inviteTeamMemberTool } from "../tools/invite-team-member";

const as = (userRole: unknown) =>
  ({ workspaceId: "ws", userId: "u", userRole, conversationId: "c", auditActor: { userId: "u" } }) as any;

describe("hasWorkspaceRole", () => {
  it.each([
    ["owner", "admin", true],
    ["admin", "admin", true],
    ["editor", "admin", false],
    ["viewer", "admin", false],
    ["owner", "editor", true],
    ["admin", "editor", true],
    ["editor", "editor", true],
    ["viewer", "editor", false],
    // An allow-list: a role nobody defined is refused, never waved through.
    ["", "editor", false],
    ["superuser", "editor", false],
    ["Owner", "admin", false],
  ] as const)("%s asking for %s is %s", (role, min, expected) => {
    expect(hasWorkspaceRole(role, min)).toBe(expected);
  });

  it("refuses a missing role", () => {
    expect(hasWorkspaceRole(undefined as any, "editor")).toBe(false);
  });
});

/** Tools that throw their refusal (the loop hands the message to the model as a tool error). */
const THROWING: Array<[string, (ctx: any) => Promise<unknown>]> = [
  [
    "create_okr",
    (ctx) => performCreateOkr({ objective: { title: "O" }, keyResults: [{ title: "K", target: 1, baseline: 0, unit: "n" }] }, ctx),
  ],
  ["create_initiative", (ctx) => performCreateInitiative({ title: "I", keyResultId: "kr" }, ctx)],
  ["update_okr_status", (ctx) => performUpdateOkrStatus({ keyResultId: "kr", status: "achieved" }, ctx)],
  ["capture_decision", (ctx) => performCaptureDecision({ title: "D" }, ctx)],
  ["create_task", (ctx) => performCreateTask({ title: "T" }, ctx)],
];

// track_metric, watch_signal and set_tracked_metric_status are paid-edition
// files; their view-only cases live in their own test files.
describe("a view-only member's Pace cannot write", () => {
  it.each(THROWING)("%s refuses a viewer", async (_name, call) => {
    await expect(call(as("viewer"))).rejects.toThrow(VIEW_ONLY_REFUSAL);
  });

  it.each(THROWING)("%s refuses a role it does not know", async (_name, call) => {
    await expect(call(as(undefined))).rejects.toThrow(VIEW_ONLY_REFUSAL);
  });
});

describe("only an owner or admin has Pace invite people", () => {
  it.each(["editor", "viewer", "", undefined])("refuses %s", async (role) => {
    await expect(performInviteTeamMember({ email: "new@example.com" }, as(role))).rejects.toThrow(
      /Only a workspace owner or admin can invite people/,
    );
  });

  it("refuses an invitation at the owner role, whoever asks", async () => {
    for (const role of ["owner", "admin"]) {
      await expect(
        performInviteTeamMember({ email: "new@example.com", role: "owner" }, as(role)),
      ).rejects.toThrow(/Nobody can be invited as an owner/);
    }
  });

  it("refuses an admin inviting an admin, as PATCH /members/:userId/role does", async () => {
    await expect(
      performInviteTeamMember({ email: "new@example.com", role: "admin" }, as("admin")),
    ).rejects.toThrow(/Only the workspace owner can invite an admin/);
  });

  it("lets an owner invite an admin (the next check, the address, is reached)", async () => {
    await expect(
      performInviteTeamMember({ email: "not-an-email", role: "admin" }, as("owner")),
    ).rejects.toThrow(/is not an email address/);
  });

  it("refuses a role outside the three an invitation can carry", async () => {
    await expect(
      performInviteTeamMember({ email: "new@example.com", role: "superuser" as any }, as("owner")),
    ).rejects.toThrow(/Nobody can be invited as an owner/);
  });

  it("offers the model only the roles the handler accepts, never owner", () => {
    expect((inviteTeamMemberTool.inputSchema as any).properties.role.enum).toEqual(["admin", "editor", "viewer"]);
  });

  it.each(["not-an-email", "a@b", "", "x@y.com, z@w.com"])("refuses the address %j", async (email) => {
    await expect(performInviteTeamMember({ email }, as("owner"))).rejects.toThrow(/is not an email address/);
  });
});
