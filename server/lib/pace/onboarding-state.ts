import type Anthropic from "@anthropic-ai/sdk";
import {
  emptyOnboardingState,
  type OnboardingExtractedState,
} from "@shared/onboarding";

export { emptyOnboardingState, type OnboardingExtractedState } from "@shared/onboarding";

/**
 * Forced-tool-use onboarding state extraction.
 *
 * Background — see memory/onboarding-state-loss.md.
 * Pre-2026-05-09, /api/pulse/onboarding sent prose history to Sonnet and asked
 * the model to mentally re-derive which of the 7 onboarding questions had been
 * answered. With dense system prompts and ambiguous user phrasing
 * ("25 people across engineering, product, and design") Sonnet drifted: it
 * mis-classified the department list as Q8 (team structure), lost track of
 * Q4 (headcount), and looped back to re-ask earlier questions. P0 pre-YC bug.
 *
 * Fix: force Sonnet to call this single tool every turn with an explicit field
 * schema. The route reads `extracted` as canonical state, persists it on the
 * assistant message metadata, and feeds it back into the next turn's system
 * prompt so the model never has to remember anything across turns.
 */

export const ONBOARDING_TOOL_NAME = "submit_onboarding_state";

const QUESTION_ORDER: Array<keyof OnboardingExtractedState> = [
  "companyDescription",
  "userRole",
  "okrScope",
  "headcount",
  "stage",
  "annualGoals",
  "challenges",
  "teamStructure",
  "cadence",
];

const QUESTION_LABELS: Record<keyof OnboardingExtractedState, string> = {
  companyDescription: "Q1 — What the company does (industry/domain)",
  userRole: "Q2 — Your role (job title)",
  okrScope: "Q3 — OKR scope (company or team)",
  teamName: "Team name (when scope is team)",
  headcount: "Q4 — Company size (employee count)",
  stage: "Q5 — Company stage (Startup / Growth / Scale-up / Enterprise)",
  annualGoals: "Q6 — Top 2-3 goals for this year",
  challenges: "Q7 — Current challenges or constraints",
  teamStructure: "Q8 — Team structure (departments or flat)",
  cadence: "Q9 — Planning cadence preference",
};

export const ONBOARDING_TOOL: Anthropic.Tool = {
  name: ONBOARDING_TOOL_NAME,
  description:
    "Record what the user has told you so far AND ask the next question. " +
    "You MUST call this tool on every turn — never reply in plain text. " +
    "Carry forward every field that was already captured (do NOT erase prior " +
    "values), then update fields based on the user's most recent message. " +
    "Then look at which fields are still null in the order Q1→Q9 and put a " +
    "single, friendly question for the FIRST null field in `nextQuestion`.",
  input_schema: {
    type: "object",
    required: ["extracted", "acknowledgment", "nextQuestion", "isComplete"],
    properties: {
      extracted: {
        type: "object",
        required: QUESTION_ORDER as string[],
        properties: {
          companyDescription: {
            type: ["string", "null"],
            description:
              "Q1: 1-2 sentence summary of what the company does. " +
              "Set as soon as the user describes their company even partially. null if not yet answered.",
          },
          userRole: {
            type: ["string", "null"],
            description:
              "The user's role / job title, e.g. 'Director of Product', 'CEO', 'Eng Manager'. null if not yet answered.",
          },
          okrScope: {
            type: ["string", "null"],
            enum: [null, "company", "team"],
            description:
              "Whether the objectives the user is describing are for the WHOLE COMPANY or for THEIR TEAM. " +
              "Set deterministically from the user's chip choice ('Whole company' → company, 'My team' → team). " +
              "If they typed prose, infer only when unambiguous; otherwise leave null and re-ask. null if not answered.",
          },
          teamName: {
            type: ["string", "null"],
            description:
              "The team's name (e.g. 'Product', 'Growth'). REQUIRED to be filled when okrScope='team' — " +
              "ask 'which team?' and capture it. Leave null when okrScope='company'.",
          },
          headcount: {
            type: ["integer", "null"],
            description:
              "Q4: integer employee count. Extract the number from phrases like " +
              "'25 people', 'about 150', 'we're a team of 12'. " +
              "If the user says '25 people across engineering, product, and design' " +
              "this counts as BOTH headcount=25 AND teamStructure='engineering, product, design' — " +
              "fill in both fields. null if not yet answered.",
          },
          stage: {
            type: ["string", "null"],
            enum: [null, "Startup", "Growth", "Scale-up", "Enterprise"],
            description:
              "Q5: company stage. Map free-form answers to the enum: " +
              "'Series A growth-stage' → Growth, 'pre-seed' → Startup, etc. null if not answered.",
          },
          annualGoals: {
            type: ["array", "null"],
            items: { type: "string" },
            description:
              "Q6: array of 1-3 short strings, each one an annual goal (e.g. ['grow ARR 2x', 'reduce churn']). null if not answered.",
          },
          challenges: {
            type: ["array", "null"],
            items: { type: "string" },
            description:
              "Q7: array of short strings naming current challenges or constraints. null if not answered.",
          },
          teamStructure: {
            type: ["string", "null"],
            description:
              "Q8: 1-sentence summary of team structure. " +
              "Examples: 'engineering, product, design teams', 'flat structure of 12 people'. " +
              "null if not yet answered.",
          },
          cadence: {
            type: ["string", "null"],
            description:
              "Q9: planning cadence (e.g. 'quarterly OKRs with bi-weekly check-ins'). null if not answered.",
          },
        },
      },
      chips: {
        type: ["array", "null"],
        description:
          "Quick-reply chips for THIS turn. When you ask the OKR-scope question (okrScope is " +
          "the first null field), return EXACTLY these two chips: " +
          "[{label:'Whole company'},{label:'My team'}]. On every other turn, including the " +
          "first (the company question is answered in the user's own words), return null.",
        items: {
          type: "object",
          required: ["label"],
          properties: { label: { type: "string" } },
        },
      },
      acknowledgment: {
        type: "string",
        description:
          "Brief, warm one-sentence acknowledgment of what the user just said. " +
          "Empty string is OK on the very first turn or when the user said nothing new.",
      },
      nextQuestion: {
        type: "string",
        description:
          "The single next question to ask, phrased as one short sentence. " +
          "Pick the FIRST null field in `extracted` (in Q1→Q9 order) and ask about that. " +
          "If `isComplete` is true, set this to: " +
          "\"Perfect! I have everything I need to create your strategy framework. Give me a moment to generate your OKRs and key results...\"",
      },
      isComplete: {
        type: "boolean",
        description:
          "True only if every field in `extracted` is non-null, EXCEPT teamName — " +
          "teamName may stay null when okrScope is 'company', but is REQUIRED " +
          "(non-null, non-empty) when okrScope is 'team'. Otherwise false.",
      },
    },
  },
};

export function isStateComplete(state: OnboardingExtractedState): boolean {
  const baseComplete = QUESTION_ORDER.every((k) => {
    const v = state[k];
    if (v === null || v === undefined) return false;
    if (Array.isArray(v) && v.length === 0) return false;
    return true;
  });
  if (!baseComplete) return false;
  // teamName is conditionally required: when scope is "team", the user must
  // name which team they're setting OKRs for. Without it, Pace would silently
  // fall back to the Company team — defeating the whole feature for team users.
  // (teamName stays optional when scope is "company" or null.)
  if (state.okrScope === "team" && (!state.teamName || !state.teamName.trim())) {
    return false;
  }
  return true;
}

/**
 * Renders the captured state for inclusion in the system prompt so Sonnet can
 * see exactly which fields are filled before deciding what to ask next.
 *
 * teamName is rendered as an extra row immediately after okrScope ONLY when
 * okrScope is "team" — this is what drives the "first ❌ field" algorithm to
 * schedule the "which team?" question. When scope is company or null, the row
 * is omitted so it never appears in the checklist.
 */
export function formatStateForPrompt(state: OnboardingExtractedState): string {
  const lines: string[] = [];
  for (const key of QUESTION_ORDER) {
    const value = state[key];
    let display: string;
    if (value === null || value === undefined) {
      display = "❌ NOT ANSWERED";
    } else if (Array.isArray(value)) {
      display = value.length === 0 ? "❌ NOT ANSWERED" : `✅ ${value.join(", ")}`;
    } else {
      display = `✅ ${String(value)}`;
    }
    lines.push(`- ${QUESTION_LABELS[key]}: ${display}`);

    // After the okrScope row, conditionally render the teamName row.
    // Only shown when scope is "team" so the model sees a pending ❌ and asks
    // "which team?" before marking the interview complete.
    if (key === "okrScope" && state.okrScope === "team") {
      const teamNameValue = state.teamName;
      const teamNameDisplay =
        teamNameValue && teamNameValue.trim()
          ? `✅ ${teamNameValue.trim()}`
          : "❌ NOT ANSWERED";
      lines.push(`- ${QUESTION_LABELS.teamName}: ${teamNameDisplay}`);
    }
  }
  return lines.join("\n");
}

/**
 * Walks the conversation history (oldest→newest, the standard chat-history
 * order the route passes to the AI) and returns the `extracted` state from
 * the MOST RECENT assistant message that has it. Scans end-to-start so the
 * rightmost match wins. Returns empty state for fresh conversations or
 * pre-fix conversations where assistant messages have no metadata.
 */
export function getPriorOnboardingState(
  messages: Array<{ role: string; metadata?: unknown }>,
): OnboardingExtractedState {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    if (!m.metadata || typeof m.metadata !== "object") continue;
    const meta = m.metadata as { onboardingState?: unknown };
    if (meta.onboardingState && typeof meta.onboardingState === "object") {
      return mergeWithEmpty(meta.onboardingState as Partial<OnboardingExtractedState>);
    }
  }
  return emptyOnboardingState();
}

function mergeWithEmpty(partial: Partial<OnboardingExtractedState>): OnboardingExtractedState {
  return { ...emptyOnboardingState(), ...partial };
}

export interface ParsedOnboardingTurn {
  extracted: OnboardingExtractedState;
  acknowledgment: string;
  nextQuestion: string;
  isComplete: boolean;
  chips: Array<{ label: string }> | null;
  /** ack + "\n\n" + nextQuestion (or just one if the other is empty). User-facing. */
  response: string;
}

/**
 * Pulls the `submit_onboarding_state` tool_use block out of the Anthropic
 * response and validates the shape. Returns null if the response is malformed
 * (callers should fall back to mock / completion-phrase detection).
 */
export function parseOnboardingToolResponse(
  message: Anthropic.Message,
): ParsedOnboardingTurn | null {
  const toolUse = message.content.find(
    (c): c is Anthropic.ToolUseBlock =>
      c.type === "tool_use" && c.name === ONBOARDING_TOOL_NAME,
  );
  if (!toolUse) return null;

  const input = toolUse.input as Partial<{
    extracted: Partial<OnboardingExtractedState>;
    acknowledgment: string;
    nextQuestion: string;
    isComplete: boolean;
    chips: Array<{ label: string }> | null;
  }>;

  if (!input || typeof input !== "object") return null;
  if (!input.extracted || typeof input.extracted !== "object") return null;
  if (typeof input.nextQuestion !== "string") return null;

  const extracted = mergeWithEmpty(input.extracted);
  const acknowledgment = (input.acknowledgment ?? "").trim();
  const nextQuestion = input.nextQuestion.trim();
  const response =
    acknowledgment && nextQuestion
      ? `${acknowledgment}\n\n${nextQuestion}`
      : nextQuestion || acknowledgment;

  const filteredChips = Array.isArray(input.chips)
    ? input.chips.filter(
        (c): c is { label: string } =>
          typeof c === "object" && c !== null && typeof (c as any).label === "string",
      )
    : null;
  const chips = filteredChips && filteredChips.length > 0 ? filteredChips : null;

  return {
    extracted,
    acknowledgment,
    nextQuestion,
    isComplete: input.isComplete === true || isStateComplete(extracted),
    chips,
    response,
  };
}
