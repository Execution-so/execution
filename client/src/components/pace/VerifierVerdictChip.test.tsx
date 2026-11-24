import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VerifierVerdictChip } from "./VerifierVerdictChip";

describe("VerifierVerdictChip", () => {
  it("grounded=true: renders ✓ Grounded chip with confidence in title", () => {
    render(<VerifierVerdictChip grounded={true} issues={[]} confidence={0.92} />);
    expect(screen.getByText(/Grounded/)).toBeInTheDocument();
    expect(screen.getByText(/Grounded/).getAttribute("title")).toContain("92%");
  });

  it("grounded=false: renders ⚠ N issues button; expand opens issue list", async () => {
    const issues = [
      { type: "ungrounded_claim" as const, claim: "sales dropped because bug", reason: "no evidence" },
      { type: "unwarranted_bridge" as const, claim: "x => y", reason: "missing causal link" },
    ];
    render(<VerifierVerdictChip grounded={false} issues={issues} confidence={0.5} />);
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByText(/2 issues/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region")).toBeInTheDocument();
    expect(screen.getByText(/sales dropped because bug/)).toBeInTheDocument();
    expect(screen.getByText(/x => y/)).toBeInTheDocument();
  });

  it("single issue: singular label", () => {
    const issues = [{ type: "missing_evidence" as const, claim: "x", reason: "y" }];
    render(<VerifierVerdictChip grounded={false} issues={issues} confidence={0.6} />);
    expect(screen.getByText(/1 issue/)).toBeInTheDocument();
    expect(screen.queryByText(/1 issues/)).toBeNull();
  });
});
