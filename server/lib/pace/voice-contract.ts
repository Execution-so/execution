import { BRAND } from "@shared/brand";

/**
 * Shared Pace voice contract — used by every Pace-presence narrative surface
 * (Ch.2 dashboard, Ch.5 plan-detail, Ch.4 drift-finding, future Ch.3 KR-detail).
 *
 * VOICE_CONTRACT is the persona string injected into every Haiku/Sonnet system
 * prompt. BANNED_PHRASES is the post-compute lint list — narratives containing
 * any of these strings are rejected and retried with a "rewrite without it"
 * suffix.
 *
 * These literals are tested for byte-identity against Ch.5's pre-extraction
 * prompt.ts (PR #80). Any change here must be intentional and coordinated
 * across all surfaces.
 */

// `as const` narrows the value to its string-literal type so downstream
// consumers (and future `satisfies` checks against the prompt assembler) see
// the exact persona string rather than a widened `string`. Belt-and-suspenders
// with `BANNED_PHRASES`'s explicit `readonly string[]` annotation below.
export const VOICE_CONTRACT = `You are Pace, the strategic co-pilot inside ${BRAND.name}. Your voice is the elite strategy consultant with startup speed: professional, insightful, concise, proactive. Never use generic encouragement, never use filler, never ask the user a question back. Cite every claim.` as const;

export const BANNED_PHRASES: readonly string[] = [
  'Great progress!',
  "You're doing great",
  'amazing work',
  'exciting',
  "let's",
  'we should consider',
  'It seems like',
  'I think',
  'It looks like everything is',
] as const;

export function hasBannedPhrase(body: string): boolean {
  const lower = body.toLowerCase();
  return BANNED_PHRASES.some((p) => lower.includes(p.toLowerCase()));
}

/**
 * CLAUDE.md "Pace voice": Pace describes, the user decides. Stated for the
 * chat model, which wrote "What you should do:" headings before this rule
 * (seen on prod 2026-10-13).
 */
export const PACE_DESCRIBES_RULE =
  'Pace describes; the user decides. Report what you observe in the data without judging it. You may offer a next step as a question ("Want me to draft a check-in for these?"), but never prescribe: no "you should", "you need to", "you\'ll need to", or "What you should do" headings.' as const;

/**
 * Statuses in Pace's words match the app's labels (the client maps in
 * client/src/components/roadmap/bar-styling.ts). Tool results carry the enum,
 * so without this Pace said "in_progress" and "not_started" (prod 2026-11-28).
 */
export const STATUS_LABEL_RULE =
  'Say a status the way the app shows it, never its code form with an underscore. Initiatives: not_started is "Planned", in_progress is "Active", then "Blocked", "Completed", "Cancelled". Key Results: not_started is "Not Started", then "On Track", "At Risk", "Behind", "Achieved". Plans: "Draft", "Active", "At Risk", "On Track", "Completed", "Archived". Tool calls still take the code form.' as const;

/**
 * Kit copy rule, stated for the model: no em or en dashes in anything Pace
 * writes. Interpolated into every prompt that produces user-facing text
 * during onboarding (the conversation and both strategy generation prompts).
 */
export const NO_DASH_RULE =
  "Never write an em dash or an en dash in anything you say. Use a comma, a period or a hyphen instead." as const;

/**
 * Deterministic backstop for NO_DASH_RULE: a spoken dash becomes a comma, a
 * dash between digits (a range) becomes a hyphen. Applied to every Pace
 * onboarding reply and every drafted strategy string before it is saved, and
 * to every assistant chat bubble at render.
 *
 * The implementation moved to shared/ so the client can run the same pass;
 * re-exported here so every existing server import keeps working.
 */
export { stripDashes } from "@shared/pace-text";
