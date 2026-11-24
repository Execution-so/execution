import { describe, it, expect, vi, beforeEach } from "vitest";

// Capture whatever is handed to db.update(...).set(...)
const setSpy = vi.fn(() => ({ where: vi.fn(async () => {}) }));
const selectLimitSpy = vi.fn(() => Promise.resolve([] as unknown[]));

vi.mock("../../db", () => ({
  db: {
    update: vi.fn(() => ({ set: setSpy })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: selectLimitSpy })),
      })),
    })),
  },
}));

import { setWorkspaceTier, initializeTrial } from "./trial-manager";

const lastSetPayload = () => setSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>;

beforeEach(() => {
  setSpy.mockClear();
  selectLimitSpy.mockClear();
});

describe("setWorkspaceTier — C2 trial claw-back", () => {
  it("marks the trial converted when moving a workspace to a paid tier", async () => {
    // Without this, downgradeAllExpiredTrials (trialConverted=false AND tier!=free)
    // re-downgrades every admin upgrade to free on the next daily run, forever.
    await setWorkspaceTier("ws1", "pro");
    expect(lastSetPayload()).toMatchObject({
      subscriptionTier: "pro",
      plan: "pro",
      trialConverted: true,
    });
  });

  // fails_when=a tier change keeps the old tier's overage, so a workspace moved
  // from a trial to Free runs past Free's budget (tier walk, 2026-11-13)
  it.each([
    ["free", 400_000, 0],
    ["pro_plus", 12_000_000, 1.5],
  ] as const)("brings %s's own budget and overage cap", async (tier, budget, cap) => {
    await setWorkspaceTier("ws1", tier);
    expect(lastSetPayload()).toMatchObject({ monthlyTokenBudget: budget, overageCapMultiplier: cap });
  });

  it("does not mark the trial converted when moving a workspace to free", async () => {
    await setWorkspaceTier("ws1", "free");
    expect(lastSetPayload().trialConverted).toBeUndefined();
  });

  it("lets an explicit trialConverted override win, so starting a trial still works", async () => {
    await initializeTrial("ws1");
    // initializeTrial sets the paid trial tier but must stay unconverted,
    // otherwise the trial never expires.
    expect(lastSetPayload()).toMatchObject({
      subscriptionTier: "pro",
      trialConverted: false,
    });
  });
});

describe("initializeTrial on a self-hosted install", () => {
  // protects=self-host has no trial, so nothing ever downgrades or counts down;
  // fails_when=a self-hosted workspace gets a trial end date or a paid tier.
  it("sets free with no trial end date", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    await initializeTrial("ws1");
    vi.unstubAllEnvs();
    expect(lastSetPayload()).toMatchObject({ subscriptionTier: "free", plan: "free" });
    expect(lastSetPayload().trialEndsAt).toBeUndefined();
  });
});
