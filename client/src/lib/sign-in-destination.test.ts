import { describe, it, expect } from "vitest";
import { signInDestination } from "./sign-in-destination";

const own = { id: "own", role: "owner", onboardingCompleted: false };
const joined = { id: "joined", role: "editor", onboardingCompleted: false };

describe("signInDestination", () => {
  it("sends the owner of an unfinished landing workspace to the creator interview", () => {
    expect(signInDestination([own], "own")).toBe("/onboarding");
  });

  it("sends a member of someone else's unfinished workspace to the dashboard", () => {
    expect(signInDestination([joined], "joined")).toBe("/dashboard");
    expect(signInDestination([{ ...joined, role: "admin" }], "joined")).toBe("/dashboard");
  });

  it("looks only at the workspace the sign in lands in, the saved one", () => {
    // Owns an empty sign up workspace and joined another, which is saved.
    expect(signInDestination([own, joined], "joined")).toBe("/dashboard");
    expect(signInDestination([joined, own], "own")).toBe("/onboarding");
  });

  it("lands in the first workspace when the saved one is not theirs", () => {
    expect(signInDestination([own, joined], "gone")).toBe("/onboarding");
    expect(signInDestination([joined, own], null)).toBe("/dashboard");
  });

  // protects=a locked owner is not sent to an interview every write of which is refused (decision 0016).
  it("sends the owner of a locked workspace to the dashboard even before onboarding", () => {
    expect(signInDestination([{ ...own, locked: true }], "own")).toBe("/dashboard");
  });

  it("sends a finished owner, and someone in no workspace, to the dashboard", () => {
    expect(signInDestination([{ ...own, onboardingCompleted: true }], "own")).toBe("/dashboard");
    expect(signInDestination([], null)).toBe("/dashboard");
  });
});
