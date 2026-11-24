import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isOverdue } from "./for-you";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("isOverdue", () => {
  const now = new Date("2026-04-15T12:00:00Z");
  // Use an old planCreatedAt so calibration window is already past for all existing tests
  const oldPlanCreated = new Date("2026-01-01T00:00:00Z");

  it("returns false when never checked in and plan just started", () => {
    const planStart = new Date("2026-04-12T00:00:00Z"); // 3 days ago
    expect(isOverdue(null, planStart, oldPlanCreated, 7, now)).toBe(false);
  });

  it("returns true when never checked in and plan started 8 days ago", () => {
    const planStart = new Date("2026-04-07T00:00:00Z"); // 8 days ago
    expect(isOverdue(null, planStart, oldPlanCreated, 7, now)).toBe(true);
  });

  it("returns false when last check-in was 3 days ago", () => {
    const planStart = new Date("2026-01-01T00:00:00Z");
    const lastCheckin = new Date("2026-04-12T12:00:00Z"); // 3 days ago
    expect(isOverdue(lastCheckin, planStart, oldPlanCreated, 7, now)).toBe(false);
  });

  it("returns true when last check-in was 8 days ago", () => {
    const planStart = new Date("2026-01-01T00:00:00Z");
    const lastCheckin = new Date("2026-04-07T12:00:00Z"); // 8 days ago
    expect(isOverdue(lastCheckin, planStart, oldPlanCreated, 7, now)).toBe(true);
  });

  it("handles cadence crossing month boundary", () => {
    const planStart = new Date("2026-01-01T00:00:00Z");
    const lastCheckin = new Date("2026-03-25T12:00:00Z");
    const laterNow = new Date("2026-04-02T12:00:00Z"); // 8 days later
    expect(isOverdue(lastCheckin, planStart, oldPlanCreated, 7, laterNow)).toBe(true);
  });
});

import { dueWithin } from "./for-you";

describe("dueWithin", () => {
  const now = new Date("2026-04-15T12:00:00Z");

  it("returns null when not yet due (checked in today)", () => {
    const lastCheckin = new Date("2026-04-15T08:00:00Z");
    expect(dueWithin(lastCheckin, 7, 7, now)).toBeNull();
  });

  it("returns dueInDays when due within window", () => {
    const lastCheckin = new Date("2026-04-10T12:00:00Z");
    expect(dueWithin(lastCheckin, 7, 7, now)).toEqual({ dueInDays: 2 });
  });

  it("returns null when already overdue (negative days)", () => {
    const lastCheckin = new Date("2026-04-07T12:00:00Z");
    expect(dueWithin(lastCheckin, 7, 7, now)).toBeNull();
  });

  it("returns dueInDays=0 for due today", () => {
    const lastCheckin = new Date("2026-04-08T12:00:00Z");
    expect(dueWithin(lastCheckin, 7, 7, now)).toEqual({ dueInDays: 0 });
  });

  it("returns null when never checked in (caller treats as overdue via isOverdue)", () => {
    expect(dueWithin(null, 7, 7, now)).toBeNull();
  });
});

describe("isOverdue — calibration window", () => {
  const cadence = 7;
  const now = new Date("2026-05-09T12:00:00Z");

  it("returns false when plan was created within the last 7 days, even if started months ago", () => {
    const planStart = new Date("2025-12-01T00:00:00Z"); // long-ago start
    const planCreated = new Date("2026-05-04T00:00:00Z"); // 5 days ago
    expect(isOverdue(null, planStart, planCreated, cadence, now)).toBe(false);
  });

  it("returns true once the plan is older than the calibration window AND there's no check-in", () => {
    const planStart = new Date("2026-04-01T00:00:00Z"); // started 38 days ago
    const planCreated = new Date("2026-04-01T00:00:00Z"); // also created 38 days ago — calibration done
    expect(isOverdue(null, planStart, planCreated, cadence, now)).toBe(true);
  });

  it("returns false at day-6.99 (just inside the calibration window)", () => {
    // planCreated 6 days 23 hours 30 min ago: planAgeDays ≈ 6.979 < 7 → calibration fires
    const planCreated = new Date(now.getTime() - (DAY_MS * 7 - 30 * 60 * 1000));
    const planStart = planCreated;
    expect(isOverdue(null, planStart, planCreated, cadence, now)).toBe(false);
  });

  it("at day-7 exactly the calibration window has just expired (strict less-than) — falls through to the overdue check", () => {
    const planCreated = new Date(now.getTime() - DAY_MS * 7);
    const planStart = planCreated;
    // calibration guard does NOT fire (planAgeDays = 7, not < 7).
    // Overdue check: now - planStart = 7 days, > 7 days is false → not overdue.
    // Net behavior: still false, but for a different reason than calibration.
    expect(isOverdue(null, planStart, planCreated, cadence, now)).toBe(false);
  });
});

import { canApproveAction } from "./for-you";

describe("canApproveAction", () => {
  const baseAction = {
    id: "a1",
    teamId: "team-1",
    status: "proposed" as const,
  };

  it("workspace owner can approve any action", () => {
    expect(canApproveAction({ workspaceRole: "owner" }, baseAction, [])).toBe(true);
  });

  it("workspace admin can approve any action", () => {
    expect(canApproveAction({ workspaceRole: "admin" }, baseAction, [])).toBe(true);
  });

  it("team lead can approve an action scoped to their team", () => {
    const roles = [{ teamId: "team-1", role: "lead" as const }];
    expect(canApproveAction({ workspaceRole: "editor" }, baseAction, roles)).toBe(true);
  });

  it("team editor cannot approve — lead only", () => {
    const roles = [{ teamId: "team-1", role: "editor" as const }];
    expect(canApproveAction({ workspaceRole: "editor" }, baseAction, roles)).toBe(false);
  });

  it("unrelated member cannot approve an action on another team", () => {
    const roles = [{ teamId: "team-2", role: "lead" as const }];
    expect(canApproveAction({ workspaceRole: "editor" }, baseAction, roles)).toBe(false);
  });

  it("returns false when action has no teamId and user is not workspace admin", () => {
    const roles = [{ teamId: "team-1", role: "lead" as const }];
    expect(canApproveAction({ workspaceRole: "editor" }, { ...baseAction, teamId: null }, roles)).toBe(false);
  });

  // protects=17A: a nightly_cycle card is approvable by a workspace owner only;
  // fails_when=an admin or the team lead of the card's team can approve a nightly card, or the owner cannot;
  // no_claim=the approve/reject routes (agent-actions.nightly.test.ts covers those)
  it("nightly_cycle rows: owner only, not admin, not the team lead", () => {
    const nightly = { ...baseAction, source: "nightly_cycle" };
    const lead = [{ teamId: "team-1", role: "lead" as const }];
    expect(canApproveAction({ workspaceRole: "owner" }, nightly, [])).toBe(true);
    expect(canApproveAction({ workspaceRole: "admin" }, nightly, [])).toBe(false);
    expect(canApproveAction({ workspaceRole: "editor" }, nightly, lead)).toBe(false);
  });

  // protects=other proposals keep today's rule when they carry some other source;
  // fails_when=a non-nightly source triggers the owner-only rule;
  // no_claim=the rule for rows with no source (covered by the cases above)
  it("a non-nightly source keeps today's rule", () => {
    const other = { ...baseAction, source: "value_feed" };
    const lead = [{ teamId: "team-1", role: "lead" as const }];
    expect(canApproveAction({ workspaceRole: "admin" }, other, [])).toBe(true);
    expect(canApproveAction({ workspaceRole: "editor" }, other, lead)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// computeForYou aggregator
// ---------------------------------------------------------------------------
// computeForYou's 6 reads run via Promise.all, each through a named storage
// function (not raw sequential db.select() calls). Unlike the team-dashboard
// FIFO queue, each is stubbed directly with its own mockResolvedValue in
// read order.

const mockListUserOwnedKRsWithCadence = vi.fn();
const mockListUserOwnedActiveInitiatives = vi.fn();
const mockListPendingApprovalsForUser = vi.fn();
const mockListUnreadMentionsForUser = vi.fn();
const mockListUserRelevantInsights = vi.fn();
const mockGetUserTeamsWithRoles = vi.fn();

vi.mock("../../storage", () => ({
  listUserOwnedKRsWithCadence: (...args: unknown[]) => mockListUserOwnedKRsWithCadence(...args),
  listUserOwnedActiveInitiatives: (...args: unknown[]) => mockListUserOwnedActiveInitiatives(...args),
  listPendingApprovalsForUser: (...args: unknown[]) => mockListPendingApprovalsForUser(...args),
  listUnreadMentionsForUser: (...args: unknown[]) => mockListUnreadMentionsForUser(...args),
  listUserRelevantInsights: (...args: unknown[]) => mockListUserRelevantInsights(...args),
  getUserTeamsWithRoles: (...args: unknown[]) => mockGetUserTeamsWithRoles(...args),
}));

import { computeForYou } from "./for-you";

describe("computeForYou", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2020-02-01T00:00:00Z"));
    mockListUserOwnedKRsWithCadence.mockResolvedValue([
      {
        id: "kr1",
        title: "KR One",
        planId: "p1",
        planName: "Plan One",
        planStartDate: new Date("2020-01-01T00:00:00Z"),
        planCreatedAt: new Date("2020-01-01T00:00:00Z"),
        cadenceDays: 7,
        lastCheckinAt: null,
      },
    ]);
    mockListUserOwnedActiveInitiatives.mockResolvedValue([
      { id: "i1", title: "Init One", status: "in_progress", teamId: "team1", teamColor: "#123456", updatedAt: new Date() },
    ]);
    mockListPendingApprovalsForUser.mockResolvedValue([
      {
        id: "a1",
        actionType: "JIRA_CREATE_ISSUES",
        linkedInitiativeId: "i1",
        linkedKeyResultId: null,
        initiativeTeamId: "team1",
        krTeamId: null,
        proposerId: "u2",
        proposerName: "Alice",
        expiresAt: new Date("2026-01-01T00:00:00Z"),
        createdAt: new Date("2020-01-01T00:00:00Z"),
      },
    ]);
    mockListUnreadMentionsForUser.mockResolvedValue([
      {
        id: "m1",
        title: "Mention One",
        message: "hey",
        relatedEntityType: "initiative",
        relatedEntityId: "i1",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    mockListUserRelevantInsights.mockResolvedValue([
      { id: "n1", title: "Nudge One", severity: "medium" as const, relatedEntityType: "kr", relatedEntityId: "kr1" },
    ]);
    mockGetUserTeamsWithRoles.mockResolvedValue([{ teamId: "team1", role: "lead" as const }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("assembles the full payload for one small user (overdue KR, initiative, approval, mention, nudge)", async () => {
    const result = await computeForYou("ws1", "u1", { workspaceRole: "editor" });

    // planStartDate 2020-01-01, frozen "now" 2020-02-01 = 31 days later;
    // cadenceDays 7 -> overdueByDays = 31 - 7 = 24.
    expect(result.overdue).toEqual({
      items: [{ krId: "kr1", krTitle: "KR One", planId: "p1", planName: "Plan One", overdueByDays: 24 }],
      count: 1,
    });
    expect(result.dueSoon).toEqual({ items: [], count: 0 });
    // canApproveAction: editor + lead-on-team1 role -> approved (matches the approval's teamId).
    expect(result.needsApproval).toEqual({
      items: [{
        id: "a1",
        actionType: "JIRA_CREATE_ISSUES",
        linkedInitiativeId: "i1",
        linkedKeyResultId: null,
        proposerName: "Alice",
        expiresAt: "2026-01-01T00:00:00.000Z",
      }],
      count: 1,
    });
    expect(result.mentions).toEqual({
      items: [{ id: "m1", title: "Mention One", snippet: "hey", relatedEntityType: "initiative", relatedEntityId: "i1", createdAt: "2026-01-01T00:00:00.000Z" }],
      count: 1,
    });
    expect(result.yourInitiatives).toEqual({
      items: [{ id: "i1", title: "Init One", status: "in_progress", teamColor: "#123456" }],
      count: 1,
    });
    expect(result.nudges).toEqual({
      items: [{ id: "n1", title: "Nudge One", severity: "medium", relatedEntityType: "kr", relatedEntityId: "kr1" }],
      count: 1,
    });
    expect(result.totalUnread).toBe(5); // 1 overdue + 1 approval + 1 mention + 0 dueSoon + 1 initiative + 1 nudge
    expect(result.meta).toEqual({ planCreatedAt: null, hasAnyIntegration: false, recentlyConnectedIntegration: null });
  });

  it("drops a pending approval the caller's role cannot approve", async () => {
    mockGetUserTeamsWithRoles.mockResolvedValue([{ teamId: "team1", role: "editor" as const }]); // editor, not lead
    const result = await computeForYou("ws1", "u1", { workspaceRole: "editor" });
    expect(result.needsApproval).toEqual({ items: [], count: 0 });
  });

  // protects=17A end to end in the rail: the row's source reaches canApproveAction;
  // fails_when=computeForYou drops the source, so an admin sees a nightly card;
  // no_claim=the SQL that selects the source (listPendingApprovalsForUser is mocked here)
  it("drops a nightly_cycle approval for an admin and keeps it for the owner", async () => {
    mockListPendingApprovalsForUser.mockResolvedValue([
      {
        id: "a9", actionType: "pace_call", linkedInitiativeId: null, linkedKeyResultId: null,
        initiativeTeamId: null, krTeamId: null, proposerId: "pace-system", proposerName: "Pace",
        source: "nightly_cycle", observation: "Two KRs stalled for 11 days.",
        expiresAt: new Date("2026-01-01T00:00:00Z"), createdAt: new Date("2020-01-01T00:00:00Z"),
      },
    ]);
    const admin = await computeForYou("ws1", "u1", { workspaceRole: "admin" });
    expect(admin.needsApproval.count).toBe(0);
    const owner = await computeForYou("ws1", "u1", { workspaceRole: "owner" });
    expect(owner.needsApproval.items.map((i) => i.id)).toEqual(["a9"]);
    // F3 3A: the team rail titles the row with the observation, so it must ride along.
    expect(owner.needsApproval.items[0]).toMatchObject({ source: "nightly_cycle", observation: "Two KRs stalled for 11 days." });
  });
});
