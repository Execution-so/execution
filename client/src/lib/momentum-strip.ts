/**
 * Pure helpers for the SinceLastVisitStrip on Momentum (D8).
 *
 * Visibility logic + count → human-readable copy. Lives outside the React
 * component so the rules stay testable without spinning up a full DOM.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Hours since the given ISO timestamp; null when input is null/undefined/garbage. */
export function hoursSinceIso(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return (now.getTime() - t) / HOUR_MS;
}

/**
 * True when the strip should render: user has been gone for >24h AND has not
 * dismissed the strip *since* their last login (so a fresh return after
 * dismissing the previous one still surfaces).
 */
export function shouldShowStrip(args: {
  lastLoginAt: string | null | undefined;
  lastVisitDismissedAt: string | null | undefined;
  now?: Date;
}): boolean {
  const now = args.now ?? new Date();
  const hours = hoursSinceIso(args.lastLoginAt, now);
  if (hours === null || hours <= 24) return false;
  if (!args.lastVisitDismissedAt) return true;
  const dismissed = new Date(args.lastVisitDismissedAt).getTime();
  const lastLogin = new Date(args.lastLoginAt!).getTime();
  // Dismissed AFTER the last login? user already snoozed this run.
  return dismissed < lastLogin;
}

/**
 * Map a strategy_event_type to the human phrase the strip should use.
 * Returns { singular, plural } or null if we deliberately skip that type
 * (e.g. low-signal events like document_processed).
 */
const EVENT_PHRASES: Record<string, { singular: string; plural: string } | null> = {
  okr_achieved: { singular: "1 KR achieved", plural: "{n} KRs achieved" },
  okr_missed: { singular: "1 KR slipped", plural: "{n} KRs slipped" },
  okr_modified: { singular: "1 KR updated", plural: "{n} KRs updated" },
  okr_created: { singular: "1 KR added", plural: "{n} KRs added" },
  okr_abandoned: { singular: "1 KR abandoned", plural: "{n} KRs abandoned" },
  initiative_created: { singular: "1 initiative kicked off", plural: "{n} initiatives kicked off" },
  initiative_completed: { singular: "1 initiative shipped", plural: "{n} initiatives shipped" },
  initiative_blocked: { singular: "1 initiative blocked", plural: "{n} initiatives blocked" },
  initiative_unblocked: { singular: "1 initiative unblocked", plural: "{n} initiatives unblocked" },
  checkin_submitted: { singular: "1 check-in logged", plural: "{n} check-ins logged" },
  decision_made: { singular: "1 decision logged", plural: "{n} decisions logged" },
  commit_pushed: { singular: "1 commit landed", plural: "{n} commits landed" },
  pr_merged: { singular: "1 PR merged", plural: "{n} PRs merged" },
  pr_opened: { singular: "1 PR opened", plural: "{n} PRs opened" },
  deployment_completed: { singular: "1 deployment", plural: "{n} deployments" },
  release_published: { singular: "1 release", plural: "{n} releases" },
  plan_completed: { singular: "1 plan completed", plural: "{n} plans completed" },
  plan_created: { singular: "1 plan created", plural: "{n} plans created" },
  // Skipped - too noisy / not user-action signals:
  velocity_snapshot: null,
  document_uploaded: null,
  document_processed: null,
  alignment_alert_raised: null,
  control_plane_query: null,
};

/**
 * Format an aggregate count map into the top-N human-readable phrases for the
 * strip body. Returns up to `limit` strings, ordered by count descending.
 */
export function formatEventCounts(
  counts: Record<string, number>,
  limit: number = 3,
): string[] {
  const entries = Object.entries(counts)
    .filter(([type, n]) => n > 0 && EVENT_PHRASES[type] !== null && EVENT_PHRASES[type] !== undefined)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);

  return entries.map(([type, n]) => {
    const phrase = EVENT_PHRASES[type];
    if (!phrase) return ""; // unreachable per filter above
    return n === 1 ? phrase.singular : phrase.plural.replace("{n}", String(n));
  });
}

/**
 * Lightweight relative-date formatter for "Since {date}". Uses Intl when the
 * gap is < 7 days ("Friday"); falls back to a short numeric form otherwise.
 */
export function formatSinceRelative(sinceIso: string, now: Date = new Date()): string {
  const since = new Date(sinceIso);
  const diffDays = Math.floor((now.getTime() - since.getTime()) / DAY_MS);
  if (diffDays < 1) return "yesterday";
  if (diffDays === 1) return "yesterday";
  if (diffDays <= 7) {
    return since.toLocaleDateString("en-US", { weekday: "long" });
  }
  return since.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
