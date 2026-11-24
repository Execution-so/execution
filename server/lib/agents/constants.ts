/**
 * Shared constants for the agent-action lifecycle.
 *
 * Keep values in sync with `agent_actions.expires_at` defaults in the DB
 * schema. Pre-extraction these were hardcoded as `48 * 60 * 60 * 1000` in
 * 7 different proposal-producers (Pace tool-loop handlers + Ch.4 drift
 * narrative route) — extracted per Ch.4 code-quality review T13 note.
 */

/**
 * How long a `proposed` agent_action stays approvable before transitioning
 * to `expired`. Used by every proposal producer (slack/linear/jira/clickup/
 * auto-checkin handlers + Ch.4 drift-narrative SLACK_SEND_DM insert) when
 * computing the row's `expiresAt`. Helpers should call
 * `new Date(Date.now() + PROPOSED_ACTION_EXPIRY_MS)`.
 *
 * Changing this value affects:
 *   - How long a user has to approve a proposed action from the chat / chip UI
 *   - `derivedActionStatus.status === 'expired'` thresholds across Pace
 *     narrative surfaces (Ch.4 drift, future surfaces)
 *   - Slack DM staleness on the chip / FabActionHistory view
 *
 * If you bump this past 7 days, also re-check the agent_actions janitor
 * cleanup cadence so expired rows don't accumulate indefinitely.
 */
export const PROPOSED_ACTION_EXPIRY_MS = 48 * 60 * 60 * 1000;
