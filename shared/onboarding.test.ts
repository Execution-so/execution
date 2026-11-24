import { describe, it, expect } from "vitest";
import {
  emptyOnboardingState,
  ONBOARDING_FIRST_QUESTION,
} from "./onboarding";

describe("shared onboarding module", () => {
  it("emptyOnboardingState returns all 7 fields as null", () => {
    const empty = emptyOnboardingState();
    expect(empty.companyDescription).toBeNull();
    expect(empty.headcount).toBeNull();
    expect(empty.stage).toBeNull();
    expect(empty.annualGoals).toBeNull();
    expect(empty.challenges).toBeNull();
    expect(empty.teamStructure).toBeNull();
    expect(empty.cadence).toBeNull();
  });

  it("ONBOARDING_FIRST_QUESTION is a non-empty string and asks Q1", () => {
    expect(typeof ONBOARDING_FIRST_QUESTION).toBe("string");
    expect(ONBOARDING_FIRST_QUESTION.length).toBeGreaterThan(20);
    expect(ONBOARDING_FIRST_QUESTION.toLowerCase()).toMatch(/what does/i);
  });

  it("ONBOARDING_FIRST_QUESTION names the OKR draft before asking Q1, so the later scope question is not a non-sequitur", () => {
    expect(ONBOARDING_FIRST_QUESTION).toMatch(/OKRs/);
    expect(ONBOARDING_FIRST_QUESTION.indexOf("OKRs")).toBeLessThan(ONBOARDING_FIRST_QUESTION.indexOf("What does"));
  });

  it("ONBOARDING_FIRST_QUESTION says a link to the website is enough, so the person need not type a description", () => {
    expect(ONBOARDING_FIRST_QUESTION).toMatch(/link to your website is enough, and I will read it/);
  });
});
