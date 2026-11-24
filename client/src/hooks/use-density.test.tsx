import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useDensity } from "./use-density";
import { densityTokens } from "@/lib/density-tokens";

vi.mock("./use-user-prefs", () => ({
  useUserPrefs: () => ({
    prefs: { density: "compact", tourCompletedAt: null, defaultView: null, timezone: null, lastVisitDismissedAt: null },
    setPref: vi.fn(),
    isPending: false,
  }),
}));

describe("useDensity", () => {
  it("resolves the user's stored density to DESIGN.md-aligned tokens", () => {
    const { result } = renderHook(() => useDensity());
    expect(result.current).toEqual({ rowGap: 2, rowPadY: 8, cardPad: 12, cardStackGap: 12 });
    expect(result.current).toEqual(densityTokens.compact);
  });
});
