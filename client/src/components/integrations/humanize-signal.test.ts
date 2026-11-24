import { describe, it, expect } from "vitest";
import { humanizeSignalLabel } from "./humanize-signal";

describe("humanizeSignalLabel", () => {
  it("capitalizes the source and strips a redundant leading source prefix", () => {
    expect(humanizeSignalLabel("notion", "notion_pages_sampled")).toEqual({
      source: "Notion",
      label: "Pages sampled",
    });
  });

  it("strips an onboarding_ prefix and tags it, collapsing a doubled source", () => {
    expect(humanizeSignalLabel("notion", "onboarding_notion_notion_pages_sampled")).toEqual({
      source: "Notion",
      label: "Pages sampled (onboarding)",
    });
  });

  it("leaves a key with no source prefix readable", () => {
    expect(humanizeSignalLabel("linear", "issues_open")).toEqual({
      source: "Linear",
      label: "Issues open",
    });
  });

  it("does not crash on an empty key", () => {
    expect(humanizeSignalLabel("zendesk", "")).toEqual({ source: "Zendesk", label: "" });
  });

  it("humanizes a multi-word (underscored) source consistently with the label", () => {
    expect(humanizeSignalLabel("google_drive", "google_drive_files_synced")).toEqual({
      source: "Google drive",
      label: "Files synced",
    });
  });
});
