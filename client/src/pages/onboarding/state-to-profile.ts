import type { OnboardingExtractedState } from "@shared/onboarding";

export interface ProfileRow {
  key: keyof OnboardingExtractedState;
  label: string;
  value: string;
}

const ORDER: Array<{ key: keyof OnboardingExtractedState; label: string }> = [
  { key: "userRole",           label: "Your role" },
  { key: "okrScope",           label: "OKRs for" },
  { key: "companyDescription", label: "Company" },
  { key: "stage",              label: "Stage" },
  { key: "headcount",          label: "Headcount" },
  { key: "teamStructure",      label: "Team structure" },
  { key: "annualGoals",        label: "Annual goals" },
  { key: "challenges",         label: "Challenges" },
  { key: "cadence",            label: "Cadence" },
];

export function stateToProfile(state: OnboardingExtractedState): ProfileRow[] {
  return ORDER.map(({ key, label }) => ({
    key,
    label,
    value: key === "okrScope" ? renderScope(state) : renderValue(key, state[key]),
  }));
}

function renderScope(state: OnboardingExtractedState): string {
  if (state.okrScope === "team") return state.teamName ? `${state.teamName} team` : "My team";
  if (state.okrScope === "company") return "Company-wide";
  return "";
}

function renderValue(key: keyof OnboardingExtractedState, raw: OnboardingExtractedState[keyof OnboardingExtractedState]): string {
  if (raw === null || raw === undefined) return "";
  if (key === "headcount" && typeof raw === "number") return `${raw} people`;
  if (Array.isArray(raw)) return raw.join(" · ");
  return String(raw);
}
