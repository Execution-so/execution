import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const plan = vi.hoisted(() => ({ features: {} as Record<string, boolean> | undefined }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1", features: plan.features } }),
}));

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock("@/edition");
  plan.features = {};
});

const KEYS = ["linear", "jira", "clickup", "slack", "notion"];

// fails_when=Linear goes to the app catalog where there is none, or connects natively where the catalog has it
describe("isNativeKind", () => {
  it("connects Linear natively where there is no app catalog", async () => {
    const { isNativeKind } = await import("./native-kinds");
    expect(KEYS.map((key) => isNativeKind(key, false))).toEqual([true, true, true, true, false]);
  });

  it("keeps Linear on the app catalog where there is one", async () => {
    const { isNativeKind } = await import("./native-kinds");
    expect(KEYS.map((key) => isNativeKind(key, true))).toEqual([false, true, true, true, false]);
  });
});

// protects=the app catalog is there only when the edition ships it AND the workspace's plan has it;
// fails_when=Cloud Free or Team is treated as having the catalog (Linear would be refused), or the free edition as having one.
describe("useCatalogApps", () => {
  const catalogApps = async (edition: Record<string, unknown> | "public") => {
    vi.doMock("@/edition", () => (edition === "public" ? import("@/edition.public") : edition));
    const { useCatalogApps } = await import("./native-kinds");
    return renderHook(() => useCatalogApps()).result.current;
  };

  it("is off in the free edition whatever the plan says", async () => {
    expect(await catalogApps("public")).toBe(false);
  });

  it("is on in an edition with the catalog, on a plan that has it", async () => {
    expect(await catalogApps({ composioApps: true })).toBe(true);
  });

  it("is off on a plan without the app catalog", async () => {
    plan.features = { composioApps: false };
    expect(await catalogApps({ composioApps: true })).toBe(false);
  });

  it("is on while the plan's features have not arrived", async () => {
    plan.features = undefined;
    expect(await catalogApps({ composioApps: true })).toBe(true);
  });
});
