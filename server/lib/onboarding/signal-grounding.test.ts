import { describe, it, expect, vi, beforeEach } from "vitest";

const getOnboardingSignalRunMock = vi.fn();
const isSignalEngineEnabledMock = vi.fn();
vi.mock("../../storage", () => ({ getOnboardingSignalRun: (...a: any[]) => getOnboardingSignalRunMock(...a) }));
vi.mock("./signal-engine-flag", () => ({ isSignalEngineEnabled: () => isSignalEngineEnabledMock() }));

import { buildSignalGroundingBlock, getSignalRunReads } from "./signal-grounding";
import type { MetricRead } from "@shared/onboarding-signals";

const READS: MetricRead[] = [
  { tool: "posthog", metricKey: "wau", label: "Weekly active users", value: 31, unit: "count", origin: "deterministic", readAt: "2026-11-13T09:12:41.123Z" },
  { tool: "amplitude", metricKey: "mau", label: "Monthly active users", value: 1200, unit: "count", origin: "agentic", readAt: "2026-11-13T09:12:41.123Z" },
];
const READS_BLOCK =
  "## Numbers read from connected tools\n" +
  "- readKey wau: Weekly active users = 31 (PostHog, read 2026-11-13 09:12 UTC)\n" +
  "- readKey mau: Monthly active users = 1200 (Amplitude, read 2026-11-13 09:12 UTC)\n" +
  "\n" +
  "When a Key Result measures exactly one of these, set its readKey. The server fills the baseline from the read.";

beforeEach(() => {
  getOnboardingSignalRunMock.mockReset();
  isSignalEngineEnabledMock.mockReset();
  isSignalEngineEnabledMock.mockReturnValue(true);
});

describe("buildSignalGroundingBlock", () => {
  it("returns '' when the flag is off (no DB read)", async () => {
    isSignalEngineEnabledMock.mockReturnValue(false);
    expect(await buildSignalGroundingBlock("c1")).toBe("");
    expect(getOnboardingSignalRunMock).not.toHaveBeenCalled();
  });

  it("emits a '## Signals Pace detected' block with each card's prose + the do-not-invent instruction", async () => {
    getOnboardingSignalRunMock.mockResolvedValue({
      runKey: "k",
      status: "done-with-signals",
      cards: [
        { type: "drift", sourceLabel: "Linear", prose: "23 in-flight issues have no owner" },
        { type: "signal", sourceLabel: "Stripe", prose: "MRR is $42,000 — 4% of your $1,000,000 target" },
      ],
    });
    const out = await buildSignalGroundingBlock("c1");
    expect(out).toContain("## Signals Pace detected");
    expect(out).toContain("23 in-flight issues have no owner");
    expect(out).toContain("MRR is $42,000 — 4% of your $1,000,000 target");
    expect(out).toContain("do not invent metrics beyond these");
    // Lock in the per-card bullet wire format (type token + sourceLabel + verbatim prose).
    expect(out).toContain("- [drift] Linear: 23 in-flight issues have no owner");
    expect(out).toContain("- [signal] Stripe: MRR is $42,000 — 4% of your $1,000,000 target");
  });

  it("returns '' when there is no run or zero cards", async () => {
    getOnboardingSignalRunMock.mockResolvedValue(null);
    expect(await buildSignalGroundingBlock("c1")).toBe("");
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-empty", cards: [] });
    expect(await buildSignalGroundingBlock("c1")).toBe("");
  });

  it("fails open to '' when getOnboardingSignalRun throws", async () => {
    getOnboardingSignalRunMock.mockRejectedValue(new Error("db down"));
    expect(await buildSignalGroundingBlock("c1")).toBe("");
  });

  it("lists each read by readKey, even with no cards (a goal with no absolute target makes none)", async () => {
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-empty", cards: [], metricReads: READS });
    expect(await buildSignalGroundingBlock("c1")).toBe(READS_BLOCK);
  });

  it("puts the reads block after the signals block", async () => {
    getOnboardingSignalRunMock.mockResolvedValue({
      runKey: "k",
      status: "done-with-signals",
      cards: [{ type: "drift", sourceLabel: "Linear", prose: "23 in-flight issues have no owner" }],
      metricReads: READS,
    });
    const out = await buildSignalGroundingBlock("c1");
    expect(out.startsWith("## Signals Pace detected\n- [drift] Linear: 23 in-flight issues have no owner")).toBe(true);
    expect(out.endsWith(`\n\n${READS_BLOCK}`)).toBe(true);
  });

  it("has no reads block when the run read nothing, or is still running", async () => {
    const cards = [{ type: "drift", sourceLabel: "Linear", prose: "x" }];
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-with-signals", cards, metricReads: [] });
    expect(await buildSignalGroundingBlock("c1")).not.toContain("## Numbers read");
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-with-signals", cards });
    expect(await buildSignalGroundingBlock("c1")).not.toContain("## Numbers read");
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "running", cards: [], metricReads: READS });
    expect(await buildSignalGroundingBlock("c1")).toBe("");
  });
});

describe("getSignalRunReads", () => {
  it("returns a settled run's reads, done-empty included", async () => {
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-empty", cards: [], metricReads: READS });
    expect(await getSignalRunReads("c1")).toEqual(READS);
    expect(getOnboardingSignalRunMock).toHaveBeenCalledWith("c1");
  });

  it("returns [] for a running run", async () => {
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "running", cards: [], metricReads: READS });
    expect(await getSignalRunReads("c1")).toEqual([]);
  });

  it("returns [] for a missing run, or one saved before reads were kept", async () => {
    getOnboardingSignalRunMock.mockResolvedValue(null);
    expect(await getSignalRunReads("c1")).toEqual([]);
    getOnboardingSignalRunMock.mockResolvedValue({ runKey: "k", status: "done-empty", cards: [] });
    expect(await getSignalRunReads("c1")).toEqual([]);
  });

  it("fails open to [] when the run cannot be read", async () => {
    getOnboardingSignalRunMock.mockRejectedValue(new Error("db down"));
    expect(await getSignalRunReads("c1")).toEqual([]);
  });

  it("returns [] when the flag is off (no DB read)", async () => {
    isSignalEngineEnabledMock.mockReturnValue(false);
    expect(await getSignalRunReads("c1")).toEqual([]);
    expect(getOnboardingSignalRunMock).not.toHaveBeenCalled();
  });
});
