import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const edition = vi.hoisted(() => ({ sellsPlans: true }));
vi.mock("@/edition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/edition")>();
  return {
    ...actual,
    get openUpgrade() {
      return edition.sellsPlans ? () => {} : null;
    },
  };
});

import { CreateWorkspaceDialog } from "./WorkspaceSwitcher";

const open = () =>
  render(
    <CreateWorkspaceDialog open onOpenChange={() => {}} name="" onNameChange={() => {}} onSubmit={() => {}} isLoading={false} />,
  );

// protects=decisions 8 and 0016 as the new-workspace dialog states it: a 14 day Team trial, then read-only until a plan is picked. A self-hosted install has no trial and no plans, so it says nothing;
// fails_when=the dialog promises a trial where there is none, or names another plan or another fallback.
describe("the new-workspace dialog's trial note", () => {
  it("says the workspace starts on a Team trial and then becomes read-only, where plans are sold", () => {
    edition.sellsPlans = true;
    open();
    expect(screen.getByTestId("new-workspace-trial-note")).toHaveTextContent(
      "This workspace starts with a 14 day Team trial. After the trial it becomes read-only until an owner or admin picks a plan. Without a plan, workspace data may be deleted after at least 90 days.",
    );
  });

  it("says nothing about a trial in the edition that sells no plans", () => {
    edition.sellsPlans = false;
    open();
    expect(screen.getByText("Create a new workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("new-workspace-trial-note")).toBeNull();
  });
});
