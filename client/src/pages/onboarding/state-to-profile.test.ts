import { describe, it, expect } from "vitest";
import { stateToProfile } from "./state-to-profile";
import type { OnboardingExtractedState } from "@shared/onboarding";

const empty: OnboardingExtractedState = {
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

describe("stateToProfile", () => {
  it("maps backend fields to nine labeled rows in the locked order", () => {
    const rows = stateToProfile(empty);
    expect(rows.map((r) => r.label)).toEqual([
      "Your role",
      "OKRs for",
      "Company",
      "Stage",
      "Headcount",
      "Team structure",
      "Annual goals",
      "Challenges",
      "Cadence",
    ]);
    expect(rows.every((r) => !r.value)).toBe(true);
  });

  it("renders headcount as a humanised number", () => {
    const rows = stateToProfile({ ...empty, headcount: 12 });
    const headcount = rows.find((r) => r.label === "Headcount")!;
    expect(headcount.value).toBe("12 people");
  });

  it("joins array fields with bullets", () => {
    const rows = stateToProfile({
      ...empty,
      annualGoals: ["Reach $1M ARR", "Prove PMF"],
      challenges: ["No sales team", "Founder-led GTM"],
    });
    expect(rows.find((r) => r.label === "Annual goals")!.value).toBe("Reach $1M ARR · Prove PMF");
    expect(rows.find((r) => r.label === "Challenges")!.value).toBe("No sales team · Founder-led GTM");
  });

  it("passes string fields through verbatim", () => {
    const rows = stateToProfile({
      ...empty,
      companyDescription: "B2B marketplace for short-term creative talent",
      stage: "Startup",
      teamStructure: "8 eng, 2 design, 1 ops, 1 founder",
      cadence: "Quarterly OKRs, monthly check-ins",
    });
    expect(rows.find((r) => r.label === "Company")!.value).toBe("B2B marketplace for short-term creative talent");
    expect(rows.find((r) => r.label === "Stage")!.value).toBe("Startup");
    expect(rows.find((r) => r.label === "Team structure")!.value).toBe("8 eng, 2 design, 1 ops, 1 founder");
    expect(rows.find((r) => r.label === "Cadence")!.value).toBe("Quarterly OKRs, monthly check-ins");
  });

  it("renders role + OKR-scope rows at the top, scope shows team name", () => {
    const rows = stateToProfile({
      companyDescription: "B2B SaaS", userRole: "Director of Product",
      okrScope: "team", teamName: "Product", headcount: 25, stage: "Growth",
      annualGoals: ["grow"], challenges: ["churn"], teamStructure: "eng/product", cadence: "quarterly",
    } as any);
    expect(rows[0].label).toBe("Your role");
    expect(rows[0].value).toBe("Director of Product");
    expect(rows[1].label).toBe("OKRs for");
    expect(rows[1].value).toBe("Product team");
  });

  it("OKRs for shows 'Company-wide' for company scope", () => {
    const rows = stateToProfile({ okrScope: "company", teamName: null } as any);
    const scopeRow = rows.find((r) => r.label === "OKRs for")!;
    expect(scopeRow.value).toBe("Company-wide");
  });
});
