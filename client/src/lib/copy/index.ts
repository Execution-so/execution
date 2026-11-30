/**
 * Barrel re-export for v2 copy. Per-surface modules under `lib/copy/*.ts`
 * keep the wording owned by the surface team rather than buried in
 * components, and let us update vocabulary in one place when language
 * shifts (E6).
 *
 * Vocabulary policy: schema names (Plans / Objectives / Key Results /
 * Initiatives) are authoritative for UI labels - the design files use
 * "Outcomes" but homepage v2 spec collides on that term. Marketing-style
 * framing ("closed loop", "outcome owners", "Pace catches drift") is
 * allowed in subtitles, empty states, and Pace's own voice - anywhere
 * that isn't a UI label.
 */

export { commonCopy } from "./common";
export { momentumCopy } from "./momentum";
export { driftCopy } from "./drift";
export { plansCopy } from "./plans";
export { roadmapCopy } from "./roadmap";
export { initiativesCopy } from "./initiatives";
export { settingsCopy } from "./settings";
export { planDetailCopy } from "./planDetail";
export { krDetailCopy } from "./krDetail";
export { initiativeDetailCopy } from "./initiativeDetail";
export { onboardingCopy } from "./onboarding";
export { shellCopy } from "./shell";
export { commitMappingsCopy } from "./commitMappings";
export { documentsCopy } from "./documents";
export { integrationsCopy } from "./integrations";
export { strategyGraphCopy } from "./strategyGraph";
export { strategyRoomDetailCopy } from "./strategyRoomDetail";
export { strategyRoomsCopy } from "./strategyRooms";
export { activityCopy } from "./activity";
export { memoryCopy } from "./memory";
export { whereWereWeCopy } from "./whereWereWe";
export { tasksCopy } from "./tasks";

import { commonCopy } from "./common";
import { momentumCopy } from "./momentum";
import { driftCopy } from "./drift";
import { plansCopy } from "./plans";
import { roadmapCopy } from "./roadmap";
import { initiativesCopy } from "./initiatives";
import { settingsCopy } from "./settings";
import { planDetailCopy } from "./planDetail";
import { krDetailCopy } from "./krDetail";
import { initiativeDetailCopy } from "./initiativeDetail";
import { onboardingCopy } from "./onboarding";
import { shellCopy } from "./shell";
import { commitMappingsCopy } from "./commitMappings";
import { documentsCopy } from "./documents";
import { integrationsCopy } from "./integrations";
import { strategyGraphCopy } from "./strategyGraph";
import { strategyRoomDetailCopy } from "./strategyRoomDetail";
import { strategyRoomsCopy } from "./strategyRooms";
import { activityCopy } from "./activity";
import { memoryCopy } from "./memory";
import { whereWereWeCopy } from "./whereWereWe";
import { tasksCopy } from "./tasks";

/**
 * Aggregate copy bag. Use this when you need a single object - most
 * consumers prefer the named per-surface imports above.
 */
export const copy = {
  common: commonCopy,
  momentum: momentumCopy,
  drift: driftCopy,
  plans: plansCopy,
  roadmap: roadmapCopy,
  initiatives: initiativesCopy,
  settings: settingsCopy,
  planDetail: planDetailCopy,
  krDetail: krDetailCopy,
  initiativeDetail: initiativeDetailCopy,
  onboarding: onboardingCopy,
  shell: shellCopy,
  commitMappings: commitMappingsCopy,
  documents: documentsCopy,
  integrations: integrationsCopy,
  strategyGraph: strategyGraphCopy,
  strategyRoomDetail: strategyRoomDetailCopy,
  strategyRooms: strategyRoomsCopy,
  activity: activityCopy,
  memory: memoryCopy,
  whereWereWe: whereWereWeCopy,
  tasks: tasksCopy,
} as const;

export type Copy = typeof copy;
