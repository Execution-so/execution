/**
 * Dashboard v3 + Pace-presence e2e placeholder.
 *
 * Gated until a programmatic signup helper lands. Mirrors the Phase 0.5
 * coachmarks + Phase 2/3 deferred-e2e pattern.
 *
 * Once the helper exists:
 *   1. `signupFresh(page)` + `finishOnboarding(page)`
 *   2. Drive the 4-step welcome → populated transition via UI clicks
 *   3. Wait for the Pace narrative SSE `complete` event
 *   4. Exercise CitationChip / SuggestionTipCard / Strategic↔Team toggle
 */
import { test } from "@playwright/test";

test.fixme(
  "dashboard v3 happy path — welcome → populated → narrative load",
  async ({ page: _page }) => {
    // 1. Sign up + complete onboarding via helper.
    // 2. await _page.goto("/dashboard/momentum");
    //    await expect(_page.getByTestId("momentum-empty")).toBeVisible();
    // 3. Complete 4 setup steps:
    //    - Click "Review drafts" → approve a draft plan
    //    - Click "Create team" → create a non-default team
    //    - Click "Invite people" → invite a teammate (test mode)
    //    - Click "Connect" → simulate a GitHub connection
    //    - useSetupState refetches; each flip emits dashboard_setup_step_completed
    // 4. Reload → populated branch renders; PaceHero in `thinking` state.
    // 5. Wait for SSE `complete` event → narrative renders with citations.
    //    `PACE · LIVE` mono tag visible.
    // 6. Click a SuggestionTipCard → PaceChatWidget opens with prompt seeded.
    //    PostHog: dashboard_suggestion_tip_click captured.
    // 7. Click the sidebar Team link → /dashboard/team renders YourWeekHero.
  },
);

test.fixme(
  "dashboard v3 — populated state per-card empty handling",
  async ({ page: _page }) => {
    // Day-0 populated user (setup complete but no real data) → each card
    // surfaces its empty-state copy without breaking the page render.
    //  - DriftTrendCard, DriftSignalsCard, ActivityCard, VelocityBlockersCard,
    //    InitiativeLeaderboard, UpcomingCard, RecentCheckinsCard,
    //    StrategyCommitLogCard all render their empty branches.
  },
);

test.fixme(
  "dashboard v3 - team page via the sidebar preserves activeTeam",
  async ({ page: _page }) => {
    // 1. From /dashboard/momentum, click the sidebar Team link -> /dashboard/team.
    // 2. TeamContextBar shows the user's teams; primary highlighted.
    // 3. Click a non-active chip -> setActiveTeamId + new team narrative SSE
    //    opens; PostHog: dashboard_team_switched fires.
  },
);
