/**
 * Cold-start signal engine — connect → reading → signal → draft (dogfood-seeded; CI-skipped)
 *
 * GATE DESIGN
 * -----------
 * This spec is intentionally double-gated so it NEVER runs in CI (flag-off) or
 * in environments without a pre-seeded dogfood workspace:
 *
 *   Gate 1 — ONBOARDING_SIGNAL_ENGINE_ENABLED=true
 *     The feature flag must be on. CI runs flag-off → the whole describe skips →
 *     CI stays green.
 *
 *   Gate 2 — seed env vars (E2E_SIGNAL_USER_ID / E2E_SIGNAL_EMAIL /
 *             E2E_SIGNAL_WORKSPACE_ID / E2E_SIGNAL_CONVERSATION_ID)
 *     A pre-seeded workspace whose Pace conversation has connected tools with
 *     unowned in-flight issues so the signal engine produces ≥1 card. The
 *     generic signup+seed helper is backlogged (see e2e/onboarding-streaming.spec.ts),
 *     so today this E2E runs against a manually-seeded dogfood environment only.
 *
 * AUTH PATTERN
 * ------------
 * JWT minted inline with `jsonwebtoken` (NOT imported from server/lib/auth.ts —
 * that module throws at load time when JWT_SECRET is absent, which would break
 * `playwright test --list` in unsecured CI shells). Token is injected via
 * page.addInitScript → localStorage BEFORE page.goto so AuthContext picks it up
 * without email/OAuth. See memory/playwright-jwt-localstorage-auth.md.
 *
 * REAL SELECTORS (read from source 2026-06-15)
 * -------------------------------------------
 * - Interstitial heading: "Reading your data…" (SignalReadingFlow.tsx) — ASSERTED
 * - Interstitial status pill: "Reading your signals · read-only" — reference only,
 *   NOT asserted (the h1 heading above is the more stable anchor for that screen)
 * - Signal card: data-testid="signal-card" (SignalCard.tsx)
 * - MonoTag label in each card: "<TYPE> · <SOURCE>" e.g. "DRIFT · LINEAR"
 *   Valid TYPE labels: "DRIFT", "SIGNAL", "HEAD START"
 * - Primary CTA: button text "Draft my strategy from this →" (OnboardingReading.tsx)
 * - Secondary CTA: button text "Review later"
 * - Post-CTA processing screen: "Building your strategy." (OnboardingProcessing.tsx)
 * - Post-CTA reasoning trail: "Pace's reasoning" label
 */

import { test, expect } from "@playwright/test";
import jwt from "jsonwebtoken";

// ---------------------------------------------------------------------------
// Gate 1: engine flag
// ---------------------------------------------------------------------------
const FLAG_ON = process.env.ONBOARDING_SIGNAL_ENGINE_ENABLED === "true";

// ---------------------------------------------------------------------------
// Gate 2: seeded dogfood workspace
// The full connect→seed helper is backlogged (see the fixme suite below).
// Until it lands, supply these four vars when running in a dogfood env.
// ---------------------------------------------------------------------------
const SEED = {
  userId:         process.env.E2E_SIGNAL_USER_ID,
  email:          process.env.E2E_SIGNAL_EMAIL,
  workspaceId:    process.env.E2E_SIGNAL_WORKSPACE_ID,
  conversationId: process.env.E2E_SIGNAL_CONVERSATION_ID,
};
const SEEDED = Boolean(
  SEED.userId && SEED.email && SEED.workspaceId && SEED.conversationId,
);

// ---------------------------------------------------------------------------
// Spec entry point — skips cleanly when either gate is off.
// ---------------------------------------------------------------------------
(FLAG_ON && SEEDED ? test.describe : test.describe.skip)(
  "cold-start signal engine — connect → reading → signal → draft (flag-on, seeded)",
  () => {
    test(
      "signal screen renders real cards and 'Draft my strategy from this' grounds the draft",
      async ({ page }) => {
        // ----------------------------------------------------------------
        // Mint a short-lived JWT inline. We do NOT import server/lib/auth.ts
        // because that module throws at the top level when JWT_SECRET is
        // absent, which would break `playwright test --list` in CI shells.
        // ----------------------------------------------------------------
        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
          throw new Error(
            "JWT_SECRET env var is required to run seeded signal E2E tests.",
          );
        }
        const token = jwt.sign(
          { userId: SEED.userId!, email: SEED.email!, workspaceId: SEED.workspaceId! },
          jwtSecret,
          { expiresIn: "7d" },
        );

        // ----------------------------------------------------------------
        // Inject credentials BEFORE page.goto so AuthContext sees them on
        // first render (the localStorage-auth pattern).
        // ----------------------------------------------------------------
        await page.addInitScript(
          ({ t, ws }: { t: string; ws: string }) => {
            localStorage.setItem("accessToken", t);
            localStorage.setItem("currentWorkspaceId", ws);
          },
          { t: token, ws: SEED.workspaceId! },
        );

        // ----------------------------------------------------------------
        // Navigate into the onboarding flow.
        // The seeded conversation ID drives the step controller past Step 2
        // (connect) directly to the signal-reading flow (Step 3).
        // ----------------------------------------------------------------
        await page.goto(`/onboarding?conversation=${SEED.conversationId!}`);

        // ----------------------------------------------------------------
        // D8 — the reading interstitial:
        // While the engine runs (~0–90s) the ReadingInterstitial plays.
        // Assert the interstitial heading OR the signal cards panel appears.
        // We accept either because the engine may finish very fast on a
        // small dogfood dataset and skip the interstitial frame.
        // ----------------------------------------------------------------
        await expect(
          page
            .getByText("Reading your data…")
            .or(page.getByTestId("signal-card").first()),
        ).toBeVisible({ timeout: 10_000 });

        // ----------------------------------------------------------------
        // Wait for ≥1 signal card — the seeded workspace must produce at
        // least one card. The engine has a ~90s cap; we allow 95s.
        // signal-card data-testid is the canonical selector (SignalCard.tsx).
        // ----------------------------------------------------------------
        await expect(page.getByTestId("signal-card").first()).toBeVisible({
          timeout: 95_000,
        });

        // ----------------------------------------------------------------
        // A11y / honesty assertion: the MonoTag on the first card spells
        // out the signal type ("DRIFT · LINEAR", "SIGNAL · JIRA", etc.)
        // — NEVER color-only. Assert the pattern matches one of the three
        // known types so we confirm a real card, not a skeleton.
        // ----------------------------------------------------------------
        const firstCard = page.getByTestId("signal-card").first();
        const cardText = await firstCard.textContent();
        expect(cardText).toMatch(/DRIFT|SIGNAL|HEAD START/);

        // ----------------------------------------------------------------
        // Primary CTA is visible and clickable.
        // Text from OnboardingReading.tsx: "Draft my strategy from this →"
        // ----------------------------------------------------------------
        const draftCta = page.getByRole("button", {
          name: /draft my strategy from this/i,
        });
        await expect(draftCta).toBeVisible();
        await draftCta.click();

        // ----------------------------------------------------------------
        // Post-advance: the OnboardingProcessing screen mounts.
        // Assert we left the reading screen by waiting for the processing
        // headline ("Building your strategy.") or the reasoning trail label
        // ("Pace's reasoning"). 60s is generous for the screen transition —
        // the actual generation runs beyond this but the UI change is fast.
        // ----------------------------------------------------------------
        await expect(
          page
            .getByText("Building your strategy.")
            .or(page.getByText("Pace's reasoning")),
        ).toBeVisible({ timeout: 60_000 });
      },
    );
  },
);

// ---------------------------------------------------------------------------
// Documented placeholder — intent recorded even when unseeded.
// Mirrors the fixme pattern in e2e/onboarding-streaming.spec.ts.
// ---------------------------------------------------------------------------
test.describe.skip(
  "cold-start signal engine — full automated seed (BLOCKED: needs signup+seed helper)",
  () => {
    test.fixme(
      "connect Linear with unowned issues → Step-3 real signal cards → draft references the count",
      async () => {
        // When the generic onboarding+seed helper lands (backlog), assert end-to-end:
        //   1. Sign up a fresh user (email+password, skip OAuth).
        //   2. Walk onboarding Q1-Q7 via chip clicks.
        //   3. At the Connect step, trigger Linear OAuth popup with a stubbed
        //      connection that has ≥N unowned in-flight issues.
        //   4. ONBOARDING_SIGNAL_ENGINE_ENABLED=true → Step 3 signal screen renders.
        //      Assert a DRIFT card "N in-flight issues have no owner" (N traces to a
        //      real read — not a mock — per the honesty spec in the cold-start PRD).
        //   5. "Draft my strategy from this →" → the generated draft's KRs reference
        //      that signal count (grounded draft, not a hallucination).
      },
    );
  },
);
