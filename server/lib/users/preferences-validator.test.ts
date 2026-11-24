import { describe, it, expect } from "vitest";
import { validatePreferencesUpdate } from "./preferences-validator";

describe("validatePreferencesUpdate", () => {
  it("accepts a partial body with one valid field", () => {
    const result = validatePreferencesUpdate({ density: "compact" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updates).toEqual({ density: "compact" });
    }
  });

  it("accepts all five valid fields together", () => {
    const now = new Date("2026-05-02T10:00:00Z").toISOString();
    const result = validatePreferencesUpdate({
      tourCompletedAt: now,
      density: "comfortable",
      defaultView: "/dashboard",
      timezone: "Asia/Amman",
      lastVisitDismissedAt: now,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updates.tourCompletedAt).toBeInstanceOf(Date);
      expect(result.updates.density).toBe("comfortable");
      expect(result.updates.defaultView).toBe("/dashboard");
      expect(result.updates.timezone).toBe("Asia/Amman");
      expect(result.updates.lastVisitDismissedAt).toBeInstanceOf(Date);
    }
  });

  it("rejects unknown field names", () => {
    const result = validatePreferencesUpdate({ pizzaTopping: "pineapple" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/unknown field|pizzaTopping/i);
    }
  });

  it("rejects invalid density value", () => {
    const result = validatePreferencesUpdate({ density: "nope" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/density/i);
    }
  });

  it("rejects density that is not a string", () => {
    const result = validatePreferencesUpdate({ density: 42 });
    expect(result.ok).toBe(false);
  });

  it("rejects defaultView that is not a string", () => {
    const result = validatePreferencesUpdate({ defaultView: 99 });
    expect(result.ok).toBe(false);
  });

  it("rejects defaultView longer than 40 chars", () => {
    const result = validatePreferencesUpdate({ defaultView: "/" + "a".repeat(40) });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/defaultView/i);
    }
  });

  it("rejects timezone longer than 60 chars", () => {
    const result = validatePreferencesUpdate({ timezone: "X".repeat(61) });
    expect(result.ok).toBe(false);
  });

  it("rejects invalid ISO date string for tourCompletedAt", () => {
    const result = validatePreferencesUpdate({ tourCompletedAt: "yesterday" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/tourCompletedAt|date/i);
    }
  });

  it("accepts notificationsNudgeDismissedAt as ISO date string or null", () => {
    const iso = new Date().toISOString();
    const ok = validatePreferencesUpdate({ notificationsNudgeDismissedAt: iso });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.updates.notificationsNudgeDismissedAt).toBeInstanceOf(Date);
      expect(ok.updates.notificationsNudgeDismissedAt?.toISOString()).toBe(iso);
    }
    const okNull = validatePreferencesUpdate({ notificationsNudgeDismissedAt: null });
    expect(okNull.ok).toBe(true);
    if (okNull.ok) expect(okNull.updates.notificationsNudgeDismissedAt).toBeNull();
    const bad = validatePreferencesUpdate({ notificationsNudgeDismissedAt: "not-a-date" });
    expect(bad.ok).toBe(false);
  });

  it("rejects empty body (nothing to update)", () => {
    const result = validatePreferencesUpdate({});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/no updates|empty/i);
    }
  });

  it("rejects null body", () => {
    const result = validatePreferencesUpdate(null);
    expect(result.ok).toBe(false);
  });

  it("accepts null as a valid value to clear a field", () => {
    // Letting users clear their density preference back to the default.
    const result = validatePreferencesUpdate({ density: null });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updates).toEqual({ density: null });
    }
  });

  it("partial: only some fields, others are not in the update", () => {
    const result = validatePreferencesUpdate({ density: "spacious", timezone: "UTC" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.updates).sort()).toEqual(["density", "timezone"]);
    }
  });
});

describe("validatePreferencesUpdate — coachmarksSeen", () => {
  it("accepts a single-surface patch with ISO string value", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: { plans: "2026-05-10T12:00:00Z" },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updates.coachmarksSeen).toEqual({ plans: "2026-05-10T12:00:00Z" });
    }
  });

  it("accepts a multi-surface patch", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: {
        plans: "2026-05-10T12:00:00Z",
        initiatives: null,
      },
    });
    expect(result.ok).toBe(true);
  });

  it("accepts an empty object as the explicit reset signal", () => {
    const result = validatePreferencesUpdate({ coachmarksSeen: {} });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.updates.coachmarksSeen).toEqual({});
  });

  it("rejects unknown surface keys", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: { unknown: "2026-05-10T12:00:00Z" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/unknown surface: unknown/);
  });

  it("rejects non-string non-null values", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: { plans: 1234 },
    });
    expect(result.ok).toBe(false);
  });

  it("rejects invalid ISO strings", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: { plans: "not-a-date" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/coachmarksSeen.plans is not a valid ISO date/);
  });

  it("rejects null on coachmarksSeen itself (use {} to reset)", () => {
    const result = validatePreferencesUpdate({ coachmarksSeen: null });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/cannot be null/);
  });

  it("rejects non-object coachmarksSeen", () => {
    const result = validatePreferencesUpdate({ coachmarksSeen: "string" });
    expect(result.ok).toBe(false);
  });

  it("accepts coachmarksSeen alongside other prefs in the same patch", () => {
    const result = validatePreferencesUpdate({
      coachmarksSeen: { plans: "2026-05-10T12:00:00Z" },
      density: "compact",
      timezone: "America/New_York",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updates.coachmarksSeen).toEqual({ plans: "2026-05-10T12:00:00Z" });
      expect(result.updates.density).toBe("compact");
      expect(result.updates.timezone).toBe("America/New_York");
    }
  });
});
