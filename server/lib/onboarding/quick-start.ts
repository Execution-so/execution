import type { QuickStartKeyResult } from "@shared/onboarding";
import { persistOnboardingStrategy } from "./persist-strategy";
import { commitOnboardingDraft } from "./commit-draft";

/**
 * The quick start: a new team writes up to three Key Results and gets one live
 * plan, with no interview and no objectives layer on screen. Reached from
 * POST /api/onboarding/quick-start.
 */

export const QUICK_START_PLAN_NAME = "Next 90 days";

const DAY = 24 * 60 * 60 * 1000;

// toFixed, not String: String(1e-7) is "1e-7", and persistOnboardingStrategy
// keeps digits, dots and minus signs only, which would turn that into "1-7".
const numeric = (n: number) => n.toFixed(2);

function toDraftKeyResult(kr: QuickStartKeyResult) {
  if (kr.to === undefined) return { title: kr.title, baseline: "0", target: "100", unit: "%" };
  // A blank From cannot tell a count that starts at zero from a level nobody
  // measured, so it is no baseline yet: the first check-in sets it.
  const baseline = kr.from === undefined ? null : numeric(kr.from);
  return { title: kr.title, baseline, target: numeric(kr.to), unit: kr.unit ?? "" };
}

export async function createQuickStartPlan(args: {
  workspaceId: string;
  userId: string;
  workspaceRole: "owner" | "admin" | "editor" | "viewer";
  keyResults: QuickStartKeyResult[];
}): Promise<{ planId: string }> {
  const now = Date.now();

  // The plan starts today, so a Key Result nobody has checked in on yet does
  // not open as behind.
  const { plan } = await persistOnboardingStrategy({
    workspaceId: args.workspaceId,
    userId: args.userId,
    workspaceRole: args.workspaceRole,
    planStart: new Date(now),
    planEnd: new Date(now + 90 * DAY),
    data: {
      focusArea: "",
      insight: "",
      // key_results.objective_id is required, so the Key Results hang off one
      // objective. A measures only plan never shows it.
      objectives: [
        {
          title: QUICK_START_PLAN_NAME,
          description: "",
          keyResults: args.keyResults.map(toDraftKeyResult),
        },
      ],
      initiatives: [],
    },
  });

  await commitOnboardingDraft(args.workspaceId, plan.id, {
    name: QUICK_START_PLAN_NAME,
    description: "",
    measuresOnly: true,
  });
  return { planId: plan.id };
}
