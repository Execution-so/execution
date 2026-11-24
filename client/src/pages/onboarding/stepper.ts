/**
 * Onboarding 4-step frame - pure, unit-testable step contract.
 *
 * FIXED architecture contract (spec 2026-06-10-onboarding-4-step-frame-design §1):
 * Part 3 (connect-reading bundle) builds real screens for "connect" and
 * "reading" but does NOT change the Screen union, STEP_FOR_SCREEN, or
 * nextScreenAfterConnect.
 */
export type Screen = "conversation" | "connect" | "reading" | "processing" | "success";

export const STEP_FOR_SCREEN: Record<Screen, 1 | 2 | 3 | 4> = {
  conversation: 1,
  connect: 2,
  reading: 3,
  processing: 4,
  success: 4,
};

export const TOTAL_STEPS = 4;

/**
 * Locked step-chrome copy for the Part-3 screens (spec §2). Pills render
 * uppercase via textTransform - keep these sentence-case like the shipped
 * step-1/4 chrome ("Setup · question X of 9", "Pace is thinking · Ns").
 */
export const STEP_PILL_COPY = {
  connect: "Setup · step 2 of 4",
  reading: "Reading your data · step 3 of 4",
} as const;

export const CONNECT_SKIP_LINK_COPY = "Skip for now";

/** Connect-step exit transition. Part 3 passes the real count of tools
 *  connected DURING onboarding; Part 2 always passes 0 (auto-skip). */
export function nextScreenAfterConnect(toolsConnectedDuringOnboarding: number): Screen {
  return toolsConnectedDuringOnboarding >= 1 ? "reading" : "processing";
}
