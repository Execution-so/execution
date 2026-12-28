/**
 * Tests the workspace-level Pace kill switch at both gate sites:
 *   - Gate 1 (enqueue): runProactiveMonitoring early-returns when
 *     workspace.paceEnabled is false.
 *   - Gate 2 (send-time): sendAlertEmailIfRealtime + runAlertDigests both
 *     skip when workspace.paceEnabled is false.
 *
 * Per the plan's Step 6.13 + eng review fix 1.2, both gates MUST exist:
 * disabling Pace mid-flight must not leak already-queued insights to inboxes.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// ------------------- Gate 1 (monitoring.ts) -------------------

vi.mock("../storage", () => ({
  getWorkspace: vi.fn(),
  getWorkspacePlans: vi.fn(),
  getPlanObjectives: vi.fn(),
  getObjectiveKeyResults: vi.fn(),
  getWorkspaceInitiatives: vi.fn(),
  recentInsightExists: vi.fn(),
  createPulseInsight: vi.fn(),
  getAllActiveWorkspaces: vi.fn(),
  getWorkspaceMembersWithUsers: vi.fn(),
  getNotificationPreferencesForType: vi.fn(),
  getNewInsightsSince: vi.fn(),
  updateLastDigestSent: vi.fn(),
}));

vi.mock("./email", () => ({
  sendEmail: vi.fn(),
}));

vi.mock("./email-templates", () => ({
  renderAlertDigestEmail: vi.fn().mockReturnValue("<html></html>"),
}));

// monitoring reaches alerts and Slack through the edition seam; stub it so the
// test does not load every paid route. The alert gates are tested directly below.
vi.mock("../edition", () => ({
  onInsightRaised: vi.fn(),
  onHighSeverityInsights: vi.fn().mockResolvedValue(undefined),
  runDriftRadarPass: vi.fn().mockResolvedValue([]),
}));

vi.mock("@shared/schema", () => ({
  krCheckins: {},
  notificationPreferences: {},
  notifications: {},
}));

import {
  getWorkspace,
  getWorkspacePlans,
  getWorkspaceInitiatives,
  createPulseInsight,
  getAllActiveWorkspaces,
  getWorkspaceMembersWithUsers,
  getNotificationPreferencesForType,
} from "../storage";
import { sendEmail } from "./email";
import { runProactiveMonitoring } from "./monitoring";
import { isCloud } from "../test-support/edition";

describe("Pace workspace kill switch — Gate 1 (monitoring enqueue)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips the entire proactive pass when paceEnabled is false", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: false,
    } as any);

    await runProactiveMonitoring("ws1");

    // No DB traversal, no insights created.
    expect(getWorkspacePlans).not.toHaveBeenCalled();
    expect(getWorkspaceInitiatives).not.toHaveBeenCalled();
    expect(createPulseInsight).not.toHaveBeenCalled();
  });

  // protects=a locked workspace (trial ended unpaid) gets no insights or Slack forward (D2);
  // fails_when=the lock is dropped from the monitoring gate.
  it("skips the entire proactive pass when the trial ended unpaid", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: true,
      subscriptionTier: "pro",
      trialEndsAt: new Date(Date.now() - 86_400_000),
      trialConverted: false,
    } as any);

    await runProactiveMonitoring("ws1");

    expect(getWorkspacePlans).not.toHaveBeenCalled();
    expect(createPulseInsight).not.toHaveBeenCalled();
  });

  it("skips when workspace lookup returns undefined (defensive)", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce(undefined as any);

    await runProactiveMonitoring("ws-missing");

    expect(getWorkspacePlans).not.toHaveBeenCalled();
    expect(createPulseInsight).not.toHaveBeenCalled();
  });

  it("proceeds with the proactive pass when paceEnabled is true", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: true,
    } as any);
    vi.mocked(getWorkspacePlans).mockResolvedValueOnce([]);
    vi.mocked(getWorkspaceInitiatives).mockResolvedValueOnce([]);

    await runProactiveMonitoring("ws1");

    expect(getWorkspacePlans).toHaveBeenCalledWith("ws1");
    expect(getWorkspaceInitiatives).toHaveBeenCalledWith("ws1");
  });
});

// alert-digests is paid: loaded lazily so the public copy never resolves it.
describe.runIf(isCloud)("Pace workspace kill switch — Gate 2 (send-time)", () => {
  let sendAlertEmailIfRealtime: typeof import("./alert-digests").sendAlertEmailIfRealtime;
  let runAlertDigests: typeof import("./alert-digests").runAlertDigests;
  beforeAll(async () => {
    ({ sendAlertEmailIfRealtime, runAlertDigests } = await import("./alert-digests"));
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sendAlertEmailIfRealtime skips when paceEnabled is false (workspace gate wins over per-user pref)", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: false,
      name: "Test",
    } as any);

    await sendAlertEmailIfRealtime(
      "ws1",
      "kr_at_risk",
      { title: "Risky KR", description: "", severity: "high" },
      "user1",
    );

    // Workspace gate runs first: per-user pref lookup never happens.
    expect(getNotificationPreferencesForType).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sendAlertEmailIfRealtime delivers when paceEnabled is true and user opted in", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: true,
      subscriptionTier: "pro",
      name: "Test",
    } as any);
    vi.mocked(getNotificationPreferencesForType).mockResolvedValueOnce({
      emailEnabled: true,
      frequency: "realtime",
    } as any);
    vi.mocked(getWorkspaceMembersWithUsers).mockResolvedValueOnce([
      { userId: "user1", email: "u@example.com", fullName: "U" },
    ] as any);

    await sendAlertEmailIfRealtime(
      "ws1",
      "kr_at_risk",
      { title: "Risky KR", description: "", severity: "high" },
      "user1",
    );

    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("sendAlertEmailIfRealtime skips when user opted out (workspace OK, per-user no)", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: true,
      subscriptionTier: "pro",
      name: "Test",
    } as any);
    vi.mocked(getNotificationPreferencesForType).mockResolvedValueOnce({
      emailEnabled: false,
      frequency: "realtime",
    } as any);

    await sendAlertEmailIfRealtime(
      "ws1",
      "kr_at_risk",
      { title: "Risky KR", description: "", severity: "high" },
      "user1",
    );

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("runAlertDigests skips workspaces with paceEnabled=false mid-flight", async () => {
    vi.mocked(getAllActiveWorkspaces).mockResolvedValueOnce([
      { id: "ws1" } as any,
    ]);
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: false,
      name: "Test",
      timezone: "UTC",
      checkinReminderDay: "monday",
    } as any);

    await runAlertDigests();

    // Should bail before touching members or sending email.
    expect(getWorkspaceMembersWithUsers).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
