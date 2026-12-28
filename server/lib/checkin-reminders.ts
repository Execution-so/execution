import { isWorkspaceLocked } from "./billing/trial-manager";
import {
  getAllActiveWorkspaces,
  getWorkspace,
  getWorkspaceMembersWithUsers,
  getUserPendingKRs,
  getNotificationPreferencesForType,
  getAlertDigestWatermark,
  updateLastDigestSent,
} from "../storage";
import { sendEmail } from "./email";
import { renderCheckinReminderEmail } from "./email-templates";
import { db } from "../db";
import { notifications } from "@shared/schema";
import { and, eq, gte } from "drizzle-orm";
import { isDueForCadencePeriod } from "./checkin-cadence";

const APP_URL = process.env.APP_URL || "http://localhost:3000";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Check whether right now matches a workspace's configured checkin reminder day+time
 * within a 15-minute window.
 */
function isCheckinTime(
  checkinDay: string,
  checkinTime: string,
  timezone: string,
  now: Date,
): boolean {
  // Get day name in workspace timezone
  const dayName = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: timezone,
  })
    .format(now)
    .toLowerCase();

  if (dayName !== checkinDay.toLowerCase()) return false;

  // Get current time in workspace timezone
  const timeParts = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: timezone,
  })
    .format(now)
    .split(":");

  const currentMinutes = parseInt(timeParts[0], 10) * 60 + parseInt(timeParts[1], 10);

  // Parse configured time
  const [configH, configM] = checkinTime.split(":").map(Number);
  const configMinutes = configH * 60 + configM;

  // Within a 15-minute window
  return currentMinutes >= configMinutes && currentMinutes < configMinutes + 15;
}

export async function runCheckinReminders(): Promise<void> {
  const workspaces = await getAllActiveWorkspaces();

  for (const ws of workspaces) {
    try {
      const workspace = await getWorkspace(ws.id);
      // A locked workspace (trial ended unpaid) asks nobody to check in.
      if (!workspace || isWorkspaceLocked(workspace)) continue;

      const day = workspace.checkinReminderDay || "monday";
      const time = workspace.checkinReminderTime || "09:00";
      const tz = workspace.timezone || "UTC";
      const now = new Date();

      if (!isCheckinTime(day, time, tz, now)) continue;

      const members = await getWorkspaceMembersWithUsers(ws.id);

      for (const member of members) {
        // Check user preferences
        const prefs = await getNotificationPreferencesForType(member.userId, "checkin_reminder");
        if (!prefs.emailEnabled && !prefs.inAppEnabled) continue;

        const pendingKRs = await getUserPendingKRs(ws.id, member.userId);
        if (pendingKRs.length === 0) continue;

        // Cadence gate with missed-window catch-up: weekly fires every week,
        // biweekly every other week, monthly the first matching weekday of
        // the month, same as before. On top of that, once the cadence
        // anchor has passed for the current period with nothing sent for it
        // yet, this still fires: a MONTHLY workspace has exactly one
        // 15-minute send window a month, and without this a process outage
        // during that window silently skips the whole month.
        const lastSent = await getAlertDigestWatermark(member.userId, ws.id, "checkin_reminder");
        if (!isDueForCadencePeriod(workspace.defaultCheckinCadence, now, tz, lastSent)) continue;

        // Idempotency: skip if this user already got a check-in reminder in the last ~20h
        // (kills the pre-existing double-send when the startup-delay run and the interval run
        // both land in the same configured window).
        const alreadyReminded = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, member.userId),
              eq(notifications.type, "checkin_reminder"),
              gte(notifications.createdAt, new Date(now.getTime() - 20 * 60 * 60 * 1000)),
            ),
          )
          .limit(1);
        if (alreadyReminded.length > 0) continue;

        await updateLastDigestSent(member.userId, ws.id, "checkin_reminder");

        // Create in-app notification
        if (prefs.inAppEnabled) {
          await db.insert(notifications).values({
            workspaceId: ws.id,
            userId: member.userId,
            type: "checkin_reminder",
            title: "Time to check in",
            message: `You have ${pendingKRs.length} key result${pendingKRs.length !== 1 ? "s" : ""} awaiting an update.`,
          });
        }

        // Send email
        if (prefs.emailEnabled) {
          sendEmail(
            member.email,
            `Check-in reminder — ${workspace.name}`,
            renderCheckinReminderEmail({
              userName: member.fullName,
              workspaceName: workspace.name,
              pendingKRs: pendingKRs.map((kr) => ({
                title: kr.title,
                status: kr.status,
              })),
              checkinUrl: `${APP_URL}/dashboard`,
            }),
          );
        }
      }

      await delay(2000); // Pause between workspaces
    } catch (err) {
      console.error(`Check-in reminder failed for workspace ${ws.id}:`, err);
    }
  }
}
