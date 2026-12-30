export interface OnboardingExtractedState {
  companyDescription: string | null;
  userRole: string | null;          // job title, e.g. "Director of Product"
  okrScope: "company" | "team" | null;
  teamName: string | null;          // required only when okrScope === "team"
  headcount: number | null;
  stage: "Startup" | "Growth" | "Scale-up" | "Enterprise" | null;
  annualGoals: string[] | null;
  challenges: string[] | null;
  teamStructure: string | null;
  cadence: string | null;
}

export function emptyOnboardingState(): OnboardingExtractedState {
  return {
    companyDescription: null,
    userRole: null,
    okrScope: null,
    teamName: null,
    headcount: null,
    stage: null,
    annualGoals: null,
    challenges: null,
    teamStructure: null,
    cadence: null,
  };
}

export const ONBOARDING_FIRST_QUESTION =
  "Hey, I'm Pace. I'll draft your company's OKRs for review, with Objectives and measurable Key Results. You can add Initiatives after saving. What does your company actually do, in one sentence? A link to your website is enough, and I will read it.";

// =========================================================================
// PHASE 2 — Draft / Commit lifecycle types and canned Pace turn copy.
// Used by both the success-screen orchestrator and the GET /draft response.
// =========================================================================

export interface InterviewResume {
  conversationId: string;
  messages: { id: string; role: "user" | "assistant"; content: string; timestamp: string }[];
  extractedState: OnboardingExtractedState;
  complete: boolean;
}

export interface OnboardingDraftKR {
  targetQuote?: string;
  id: string;
  title: string;
  target: string;
  /** Null when nobody measured it: no read anchored it and the user stated no number. */
  baseline: string | null;
  /** The tool key whose read set the baseline (`key_results.data_source`), else null. */
  baselineFrom: string | null;
  unit: string;
  orderIndex: number;
}

export interface OnboardingDraftObjective {
  id: string;
  title: string;
  description: string;
  orderIndex: number;
  keyResults: OnboardingDraftKR[];
}

export interface OnboardingDraftInitiative {
  id: string;
  title: string;
  linkedObjectiveTitle: string;
}

export interface OnboardingDraftSummary {
  changes?: string[];
  planId: string;
  planName: string;
  timePeriodStart: string;       // ISO YYYY-MM-DD
  timePeriodEnd: string;         // ISO YYYY-MM-DD
  createdAt: string;             // ISO timestamp — used for draftAgeSeconds
  focusArea: string;
  insight: string;               // Pace strategic call-out (post-generation)
  objectives: OnboardingDraftObjective[];
  initiatives: OnboardingDraftInitiative[];
  teamScope: { teamName: string } | null;   // non-null only for team-scoped drafts
}

/**
 * The months a plan window covers, to the nearest whole month: 365 days is 12,
 * three calendar months is 3. The draft prompt, the saved plan name and the
 * review screen all read the window through this, so none of them can name a
 * length the plan does not have.
 */
export function planWindowMonths(start: Date | string, end: Date | string): number {
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / (30.44 * 24 * 60 * 60 * 1000));
}

/**
 * The names a first plan is drafted under. A draft is found again by these
 * names (the refine that replaces it, the review screen that reloads it), so
 * add a name here, never rename one.
 */
export const ONBOARDING_PLAN_NAMES = { quarter: "3-Month Strategy", year: "12-Month Strategy" } as const;

/** One Key Result as the quick start sends it (POST /api/onboarding/quick-start). */
export interface QuickStartKeyResult {
  title: string;
  /** Where the number stands today. Omitted with a `to`: no baseline yet (null), the first check-in sets it. */
  from?: number;
  /** Where it should end. Omitted: the Key Result is tracked from 0 to 100 percent. */
  to?: number;
  unit?: string;
}

export const QUICK_START_MAX_KEY_RESULTS = 3;

export const ONBOARDING_REFINE_PROMPT =
  "What would you like me to refine? I'll keep your context and try again.";

export const ONBOARDING_DISCARD_PROMPT =
  "Cleared. What feels off about this strategy direction? Tell me what to change and I'll re-do it.";
