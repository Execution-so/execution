import { describe, it, expect } from "vitest";
import { signalDescriptor } from "./signal-descriptors";

describe("signalDescriptor", () => {
  it("returns the Notion pages descriptor (linkable, NOT feeds-value eligible)", () => {
    const d = signalDescriptor("notion", "notion_pages_sampled");
    expect(d).toEqual({
      label: "Pages",
      metricKind: "count",
      unit: "pages",
      linkable: true,
      feedsValueEligible: false, // R11: capped first-page sample is not a snapshot reading
      semantics: "sampled",
    });
  });
  it("returns null for an unknown series", () => {
    expect(signalDescriptor("notion", "nope")).toBeNull();
    expect(signalDescriptor("unknown", "x")).toBeNull();
  });
});

describe("signalDescriptor linear", () => {
  it("linear_open_issue_count is a feedsValueEligible snapshot in count units", () => {
    const d = signalDescriptor("linear", "linear_open_issue_count")!;
    expect(d.feedsValueEligible).toBe(true);
    expect(d.semantics).toBe("snapshot");
    expect(d.unit).toBe("count");
    expect(d.metricKind).toBe("count");
    expect(d.linkable).toBe(true);
  });
});

describe("signalDescriptor github (F2)", () => {
  it("github_prs_merged_7d is a linkable, feeds-value eligible snapshot count", () => {
    expect(signalDescriptor("github", "github_prs_merged_7d")).toEqual({
      label: "PRs merged (last 7 days)",
      noun: "pull requests merged in the last 7 days",
      metricKind: "count",
      unit: "count",
      linkable: true,
      feedsValueEligible: true,
      semantics: "snapshot",
    });
  });

  it("labels the Composio Linear count honestly: it counts every non-archived issue (R3)", () => {
    expect(signalDescriptor("linear", "linear_open_issue_count")!.label).toBe("Linear issues (not archived)");
  });
});

describe("signalDescriptor posthog (senses spec 4.1)", () => {
  it("posthog_wau is a linkable, feeds-value eligible snapshot count of weekly active users", () => {
    expect(signalDescriptor("posthog", "posthog_wau")).toEqual({
      label: "Weekly active users",
      noun: "weekly active users",
      metricKind: "count",
      unit: "count",
      linkable: true,
      feedsValueEligible: true,
      semantics: "snapshot",
    });
  });

  it("names what each count signal counts, for the value-feed nudge", () => {
    expect(signalDescriptor("linear", "linear_open_issue_count")!.noun).toBe("issues (not archived)");
    expect(signalDescriptor("notion", "notion_pages_sampled")!.noun).toBeUndefined(); // "pages" already reads as a noun
  });
});
