/**
 * Missed-window catch-up fix for the check-in reminder cron (backlog.md
 * line 1222): a MONTHLY-cadence workspace has exactly one 15-minute send
 * window a month (the first matching weekday, day <= 7). If the cron
 * process is down during that window, the workspace used to get no
 * reminder at all that month, silently. The fix stores a per (user,
 * workspace, checkin_reminder) watermark in alert_digest_watermarks (its
 * notification_type enum already includes "checkin_reminder", the same
 * value the notifications table has always used for this feature - no
 * schema change needed) and fires a catch-up send once the cadence anchor
 * has passed with nothing sent for the current period yet.
 *
 * Mocks the storage layer the same way alert-digests.test.ts does, plus the
 * db module directly (checkin-reminders.ts also does two raw db calls of
 * its own: the same-day idempotency check and the notifications insert).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../storage", () => ({
  getAllActiveWorkspaces: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceMembersWithUsers: vi.fn(),
  getUserPendingKRs: vi.fn(),
  getNotificationPreferencesForType: vi.fn(),
  getAlertDigestWatermark: vi.fn(),
  updateLastDigestSent: vi.fn(),
}));
vi.mock("./email", () => ({ sendEmail: vi.fn() }));
vi.mock("./email-templates", () => ({ renderCheckinReminderEmail: () => "<html/>" }));
vi.mock("../db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    insert: () => ({ values: async () => undefined }),
  },
}));

import * as storage from "../storage";
import { sendEmail } from "./email";
import { runCheckinReminders } from "./checkin-reminders";

const S = storage as unknown as Record<string, ReturnType<typeof vi.fn>>;
const MEMBER = { userId: "u1", email: "u1@example.com", fullName: "U One" };
const KR = { id: "kr1", title: "KR", status: "on_track", currentValue: "1", target: "10" };

const WORKSPACE = {
  id: "ws-a",
  name: "Workspace A",
  timezone: "UTC",
  checkinReminderDay: "monday",
  checkinReminderTime: "09:00",
  defaultCheckinCadence: "monthly",
};

function freeze(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

beforeEach(() => {
  vi.resetAllMocks();
  S.getAllActiveWorkspaces.mockResolvedValue([{ id: "ws-a" }]);
  S.getWorkspace.mockResolvedValue(WORKSPACE);
  S.getWorkspaceMembersWithUsers.mockResolvedValue([MEMBER]);
  S.getUserPendingKRs.mockResolvedValue([KR]);
  S.getNotificationPreferencesForType.mockResolvedValue({
    emailEnabled: true,
    inAppEnabled: true,
    frequency: "realtime",
  });
  S.getAlertDigestWatermark.mockResolvedValue(null);
  S.updateLastDigestSent.mockResolvedValue(undefined);
  vi.mocked(sendEmail).mockResolvedValue({ id: "email-1" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runCheckinReminders monthly catch-up", () => {
  it("sends a catch-up reminder once the missed monthly window has passed, and writes the watermark", async () => {
    // June 8 2026 is the SECOND Monday (day 8, past the day<=7 window) - the
    // normal window for this month already came and went with no send, and
    // there is no watermark from an earlier attempt.
    freeze("2026-06-08T09:00:00Z");

    await runCheckinReminders();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(S.updateLastDigestSent).toHaveBeenCalledWith("u1", "ws-a", "checkin_reminder");
  });

  // protects=a locked workspace (trial ended unpaid) asks nobody to check in (D2);
  // fails_when=the lock gate is dropped from the reminder loop.
  it("sends nothing for a workspace whose trial ended unpaid", async () => {
    freeze("2026-06-08T09:00:00Z");
    S.getWorkspace.mockResolvedValue({
      ...WORKSPACE,
      subscriptionTier: "pro",
      trialEndsAt: new Date("2026-06-01T00:00:00Z"),
      trialConverted: false,
    });

    await runCheckinReminders();

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not send a second reminder later the same period", () => {
    // A watermark already exists from earlier in June - inside the current
    // monthly period - so the catch-up gate must not fire again.
    S.getAlertDigestWatermark.mockResolvedValue(new Date("2026-06-08T09:00:05Z"));
    freeze("2026-06-08T09:15:00Z");

    return runCheckinReminders().then(() => {
      expect(sendEmail).not.toHaveBeenCalled();
      expect(S.updateLastDigestSent).not.toHaveBeenCalled();
    });
  });

  it("sends again next period even with an older watermark", async () => {
    // Watermark from June (a prior period); July 6 is the normal in-window
    // Monday for the new month.
    S.getAlertDigestWatermark.mockResolvedValue(new Date("2026-06-08T09:00:05Z"));
    freeze("2026-07-06T09:00:00Z");

    await runCheckinReminders();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(S.updateLastDigestSent).toHaveBeenCalledWith("u1", "ws-a", "checkin_reminder");
  });
});

describe("runCheckinReminders weekly (unchanged)", () => {
  it("still sends in the normal in-window case", async () => {
    S.getWorkspace.mockResolvedValue({ ...WORKSPACE, defaultCheckinCadence: "weekly" });
    freeze("2026-06-01T09:00:00Z"); // a Monday

    await runCheckinReminders();

    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
