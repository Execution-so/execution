import { describe, it, expect } from "vitest";
import { copy } from "./index";

/**
 * Coverage gate for the v2 copy modules. Catches accidental empty strings
 * (a common refactor footgun) and proves every surface ships a non-trivial
 * subtitle so we don't regress to the generic "Manage and track OKRs"
 * copy that the redesign was supposed to retire.
 */

function collectStrings(value: unknown, path: string[] = []): Array<{ path: string; value: string }> {
  if (typeof value === "string") {
    return [{ path: path.join("."), value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => collectStrings(v, [...path, String(i)]));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => collectStrings(v, [...path, k]));
  }
  return [];
}

describe("v2 copy modules", () => {
  it("ships a non-trivial subtitle on every redesigned surface", () => {
    const surfaces = ["momentum", "drift", "plans", "roadmap", "initiatives", "tasks"] as const;
    for (const s of surfaces) {
      const subtitle = (copy[s] as { subtitle?: string }).subtitle;
      expect(subtitle, `${s}.subtitle`).toBeTruthy();
      expect((subtitle ?? "").length, `${s}.subtitle is too short`).toBeGreaterThan(20);
    }
  });

  it("contains no empty string values across any module", () => {
    const all = collectStrings(copy);
    const empty = all.filter((e) => e.value === "");
    expect(empty, `Empty strings: ${JSON.stringify(empty)}`).toEqual([]);
  });

  it("retired the legacy 'Manage and track OKRs' generic subtitle", () => {
    const all = collectStrings(copy);
    const generic = all.filter((e) => /manage and track okrs/i.test(e.value));
    expect(generic).toEqual([]);
  });

  it("never says 'Pulse' in user-facing copy (we use 'Pace')", () => {
    const all = collectStrings(copy);
    const pulse = all.filter((e) => /\bpulse\b/i.test(e.value));
    expect(pulse).toEqual([]);
  });

  // Kit rule: no em or en dashes authored anywhere (DESIGN.md voice). Hyphens,
  // commas, colons, or a full stop instead.
  it("contains no em or en dashes in any copy value", () => {
    const all = collectStrings(copy);
    const dashes = all.filter((e) => /[\u2013\u2014]/.test(e.value));
    expect(dashes, `Dashes: ${JSON.stringify(dashes.map((d) => d.path))}`).toEqual([]);
  });
});
// Customer names in any file, copy included: edition/build-public.sh fails on them.
