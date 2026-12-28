import { describe, it, expect, vi, beforeEach } from "vitest";

// Capture whatever is handed to db.update(...).set(...)
const setSpy = vi.fn(() => ({ where: vi.fn(async () => {}) }));
const selectLimitSpy = vi.fn(() => Promise.resolve([] as unknown[]));
const ownedWorkspacesSpy = vi.fn(() => Promise.resolve([] as unknown[]));

vi.mock("../../db", () => ({
  db: {
    update: vi.fn(() => ({ set: setSpy })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: selectLimitSpy })),
        innerJoin: vi.fn(() => ({
          where: ownedWorkspacesSpy,
        })),
      })),
    })),
  },
}));

import { setWorkspaceTier, initializeTrial, isWorkspaceLocked, startTrial, startsWithTrial, recoverMissedTrial } from "./trial-manager";

const lastSetPayload = () => setSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>;

beforeEach(() => {
  setSpy.mockClear();
  selectLimitSpy.mockClear();
  ownedWorkspacesSpy.mockClear();
});

describe("setWorkspaceTier — C2 trial claw-back", () => {
  it("marks the trial converted when moving a workspace to a paid tier", async () => {
    // Without this, a workspace an admin converts stays locked: isWorkspaceLocked
    // reads trialConverted=false with a past trial end as an unpaid trial.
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
    ["free", 125_000, 0],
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

describe("isWorkspaceLocked (decision 0016)", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const past = new Date("2026-12-18T00:00:00Z");
  const future = new Date("2026-12-30T00:00:00Z");
  // protects=the one lock rule; fails_when=a clause is dropped or inverted, or self-host locks.
  it.each([
    ["Cloud free (no Cloud Free)", { subscriptionTier: "free", trialEndsAt: null, trialConverted: false, stripeSubscriptionStatus: null }, true],
    ["Cloud trialing", { subscriptionTier: "pro", trialEndsAt: future, trialConverted: false, stripeSubscriptionStatus: null }, false],
    ["Cloud trial ended unpaid", { subscriptionTier: "pro", trialEndsAt: past, trialConverted: false, stripeSubscriptionStatus: null }, true],
    ["Cloud trial ended, ISO string from a raw read", { subscriptionTier: "pro", trialEndsAt: past.toISOString(), trialConverted: false, stripeSubscriptionStatus: null }, true],
    ["Cloud converted after the end", { subscriptionTier: "pro", trialEndsAt: past, trialConverted: true, stripeSubscriptionStatus: null }, false],
    ["Cloud paid with no trial date", { subscriptionTier: "pro_plus", trialEndsAt: null, trialConverted: false, stripeSubscriptionStatus: null }, false],
    ["a partial row (no tier, no trial) does not lock", { subscriptionTier: null, trialEndsAt: null, trialConverted: null, stripeSubscriptionStatus: null }, false],
  ] as const)("%s", (_label, ws, locked) => {
    expect(isWorkspaceLocked(ws, now)).toBe(locked);
  });

  // protects=a paid workspace locks only when Stripe gave up (D4: retry, then lock), whatever its trial says (D10);
  // fails_when=a dead status is missed, a live or pending one locks, or the new clause hides the trial rule.
  it.each([
    ["active", false],
    ["trialing", false],
    ["past_due", false],
    ["incomplete", false],
    ["incomplete_expired", false],
    ["canceled", true],
    ["unpaid", true],
    ["paused", true],
  ] as const)("a converted workspace with subscription status %s locks: %s", (status, locked) => {
    expect(isWorkspaceLocked({ subscriptionTier: "pro", trialEndsAt: past, trialConverted: true, stripeSubscriptionStatus: status }, now)).toBe(locked);
  });

  it("never locks on a self-hosted server", () => {
    vi.stubEnv("SELF_HOSTED", "true");
    try {
      expect(isWorkspaceLocked({ subscriptionTier: "free", trialEndsAt: past, trialConverted: false, stripeSubscriptionStatus: null }, now)).toBe(false);
      expect(isWorkspaceLocked({ subscriptionTier: "pro", trialEndsAt: null, trialConverted: true, stripeSubscriptionStatus: "canceled" }, now)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// protects=one trial per owner: a locked owner cannot roll a fresh trial by making a new workspace;
// fails_when=a second workspace of an owner whose first had a trial starts another one, or self-host skips its tier set.
describe("startsWithTrial", () => {
  const owned = (o: Partial<{ role: string; trialEndsAt: Date | null; trialConverted: boolean | null }>) => ({
    role: "owner", trialEndsAt: null, trialConverted: false, ...o,
  });
  it("gives a first workspace a trial, and none to an owner who had one", () => {
    expect(startsWithTrial([])).toBe(true);
    expect(startsWithTrial([owned({ role: "editor", trialEndsAt: new Date() })])).toBe(true);
    expect(startsWithTrial([owned({ trialEndsAt: new Date(0) })])).toBe(false);
    expect(startsWithTrial([owned({ trialConverted: true })])).toBe(false);
  });
  it("always starts one on a self-hosted server (it sets the tier there)", () => {
    vi.stubEnv("SELF_HOSTED", "true");
    try {
      expect(startsWithTrial([owned({ trialEndsAt: new Date(0) })])).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("startTrial (D10)", () => {
  // protects=a one-off failure still starts the trial, a second one is logged with a searchable tag;
  // fails_when=the retry is removed or the failure is swallowed silently; no_claim=db failures are mocked.
  it("retries once and starts the trial", async () => {
    selectLimitSpy.mockRejectedValueOnce(new Error("blip"));
    await startTrial("ws1", { retryDelayMs: 0 });
    expect(lastSetPayload()).toMatchObject({ subscriptionTier: "pro", trialConverted: false });
  });

  it("logs [trial-init-failed] after a second failure and does not throw", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    selectLimitSpy.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
    await expect(startTrial("ws9", { retryDelayMs: 0 })).resolves.toBeUndefined();
    expect(err.mock.calls[0][0]).toBe("[trial-init-failed] workspace=ws9");
    err.mockRestore();
  });
});

describe("recoverMissedTrial", () => {
  const freeNeverTrialed = {
    subscriptionTier: "free",
    trialEndsAt: null,
    trialConverted: false,
    stripeSubscriptionStatus: null,
  };

  it("starts the trial when the workspace is free with no trial history and the owner never had a trial", async () => {
    ownedWorkspacesSpy.mockResolvedValueOnce([{ role: "owner", trialEndsAt: null, trialConverted: false }]);
    const recovered = await recoverMissedTrial("ws1", "u1", freeNeverTrialed);
    expect(recovered).toBe(true);
    expect(lastSetPayload()).toMatchObject({ subscriptionTier: "pro", trialConverted: false });
  });

  it("refuses recovery when the owner already had a trial on another workspace (D13)", async () => {
    ownedWorkspacesSpy.mockResolvedValueOnce([
      { role: "owner", trialEndsAt: new Date("2026-11-01T00:00:00Z"), trialConverted: false },
      { role: "owner", trialEndsAt: null, trialConverted: false },
    ]);
    const recovered = await recoverMissedTrial("ws2", "u1", freeNeverTrialed);
    expect(recovered).toBe(false);
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("short-circuits without querying DB for non-free, already trialed, converted, or self-hosted workspaces", async () => {
    expect(await recoverMissedTrial("ws1", "u1", { ...freeNeverTrialed, subscriptionTier: "pro" })).toBe(false);
    expect(await recoverMissedTrial("ws1", "u1", { ...freeNeverTrialed, trialEndsAt: new Date(0) })).toBe(false);
    expect(await recoverMissedTrial("ws1", "u1", { ...freeNeverTrialed, trialConverted: true })).toBe(false);
    expect(await recoverMissedTrial("ws1", "u1", { ...freeNeverTrialed, stripeSubscriptionStatus: "canceled" })).toBe(false);

    vi.stubEnv("SELF_HOSTED", "true");
    try {
      expect(await recoverMissedTrial("ws1", "u1", freeNeverTrialed)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(ownedWorkspacesSpy).not.toHaveBeenCalled();
  });

  it("logs [trial-init-recovery-failed] and returns false if DB fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    ownedWorkspacesSpy.mockRejectedValueOnce(new Error("db blip"));
    expect(await recoverMissedTrial("ws9", "u1", freeNeverTrialed)).toBe(false);
    expect(err.mock.calls[0][0]).toBe("[trial-init-recovery-failed] workspace=ws9");
    err.mockRestore();
  });
});
