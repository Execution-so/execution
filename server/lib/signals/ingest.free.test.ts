import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The public copy ships edition-apps.public.ts as edition-apps.ts: no Composio, no linking.
vi.mock("../../edition-apps", () => import("../../edition-apps.public"));

const storage = vi.hoisted(() => ({
  upsertWorkspaceSignal: vi.fn(async () => undefined),
  getGithubInstallationByWorkspace: vi.fn(async (_ws: string): Promise<unknown> => ({ installationId: "i-1", accountLogin: "acme", accountType: "Organization" })),
  getConnectedComposioIntegrations: vi.fn(async () => [{ integrationType: "notion" }]),
  getAllActiveWorkspaces: vi.fn(async () => [{ id: "ws-1" }]),
}));
vi.mock("../../storage", () => storage);
vi.mock("../integrations/github-app/client", () => ({ countMergedPrs: vi.fn(async () => 7) }));
const rerun = vi.hoisted(() => ({ runDetectorPass: vi.fn(async (_ws: string, _now: Date): Promise<{ raised: number; busy?: true }> => ({ raised: 1 })) }));
vi.mock("../onboarding/detectors/rerun", () => rerun);

import { ingestSignalsForWorkspace, nextUtcRun, runDailySenses, rescanWorkspace, SENSES_HOUR_UTC } from "./ingest";

const INSTALL = { installationId: "i-1", accountLogin: "acme", accountType: "Organization" };
const SATURDAY = new Date("2026-11-14T10:00:00Z");
const MONDAY_RUN = new Date("2026-11-16T01:00:00Z");
const TUESDAY_RUN = new Date("2026-11-17T01:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  storage.getGithubInstallationByWorkspace.mockImplementation(async () => INSTALL);
  storage.getAllActiveWorkspaces.mockImplementation(async () => [{ id: "ws-1" }]);
  rerun.runDetectorPass.mockImplementation(async () => ({ raised: 1 }));
  vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "false");
});
afterEach(() => { vi.unstubAllEnvs(); });

// fails_when=the free edition's ingest reaches past GitHub's merged-PRs signal
describe("signals ingest, free edition", () => {
  it("writes GitHub's merged-PRs signal and nothing from connected apps", async () => {
    const result = await ingestSignalsForWorkspace("ws-1");

    expect(result).toEqual({ ingested: 1, failed: 0, skipped: 0 });
    expect(storage.upsertWorkspaceSignal).toHaveBeenCalledTimes(1);
    expect(storage.upsertWorkspaceSignal).toHaveBeenCalledWith(
      expect.objectContaining({ source: "github", signalKey: "github_prs_merged_7d", value: 7 }),
    );
    expect(storage.getConnectedComposioIntegrations).not.toHaveBeenCalled();
  });
});

describe("ingestSignalsForWorkspace in-flight guard", () => {
  it("a second call for a busy workspace returns busy and reads nothing, another workspace runs beside it", async () => {
    let release!: () => void;
    storage.getGithubInstallationByWorkspace.mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve(INSTALL); }),
    );
    const first = ingestSignalsForWorkspace("ws-1");

    expect(await ingestSignalsForWorkspace("ws-1")).toEqual({ ingested: 0, failed: 0, skipped: 0, busy: true });
    expect(storage.getGithubInstallationByWorkspace).toHaveBeenCalledTimes(1);

    expect(await ingestSignalsForWorkspace("ws-2")).toEqual({ ingested: 1, failed: 0, skipped: 0 });

    release();
    expect(await first).toEqual({ ingested: 1, failed: 0, skipped: 0 });
    // Released once done: the next night's call for ws-1 runs.
    expect(await ingestSignalsForWorkspace("ws-1")).toEqual({ ingested: 1, failed: 0, skipped: 0 });
  });
});

describe("the 01:00 UTC schedule", () => {
  it("the next run is the next 01:00 UTC", () => {
    expect(SENSES_HOUR_UTC).toBe(1);
    expect(nextUtcRun(SATURDAY, SENSES_HOUR_UTC)).toEqual(new Date("2026-11-15T01:00:00Z"));
    expect(nextUtcRun(new Date("2026-11-15T00:59:59Z"), SENSES_HOUR_UTC)).toEqual(new Date("2026-11-15T01:00:00Z"));
    expect(nextUtcRun(new Date("2026-11-15T01:00:00Z"), SENSES_HOUR_UTC)).toEqual(new Date("2026-11-16T01:00:00Z"));
  });

  it("from a Saturday, of the next seven daily runs only Monday 01:00 UTC runs the detector pass", async () => {
    let at = SATURDAY;
    const detectorRuns: string[] = [];
    for (let i = 0; i < 7; i++) {
      at = nextUtcRun(at, SENSES_HOUR_UTC);
      rerun.runDetectorPass.mockClear();
      await runDailySenses(at);
      if (rerun.runDetectorPass.mock.calls.length > 0) detectorRuns.push(at.toISOString());
    }
    expect(detectorRuns).toEqual([MONDAY_RUN.toISOString()]);
  });
});

describe("runDailySenses", () => {
  it("on a Tuesday runs only the ingest", async () => {
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "true");
    await runDailySenses(TUESDAY_RUN);
    expect(storage.upsertWorkspaceSignal).toHaveBeenCalledTimes(1);
    expect(rerun.runDetectorPass).not.toHaveBeenCalled();
  });

  it("on a Monday with the fabric flag off runs only the detector pass", async () => {
    await runDailySenses(MONDAY_RUN);
    expect(storage.getGithubInstallationByWorkspace).not.toHaveBeenCalled();
    expect(rerun.runDetectorPass).toHaveBeenCalledTimes(1);
    expect(rerun.runDetectorPass).toHaveBeenCalledWith("ws-1", MONDAY_RUN);
  });

  it("on a Monday with the fabric flag on runs both", async () => {
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "true");
    await runDailySenses(MONDAY_RUN);
    expect(storage.upsertWorkspaceSignal).toHaveBeenCalledTimes(1);
    expect(rerun.runDetectorPass).toHaveBeenCalledWith("ws-1", MONDAY_RUN);
  });

  it("on a Tuesday with the fabric flag off reads nothing", async () => {
    await runDailySenses(TUESDAY_RUN);
    expect(storage.getAllActiveWorkspaces).not.toHaveBeenCalled();
    expect(rerun.runDetectorPass).not.toHaveBeenCalled();
  });

  it("one workspace throwing does not stop the next", async () => {
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "true");
    storage.getAllActiveWorkspaces.mockImplementation(async () => [{ id: "ws-1" }, { id: "ws-2" }]);
    rerun.runDetectorPass.mockImplementation(async (ws: string) => {
      if (ws === "ws-1") throw new Error("boom");
      return { raised: 1 };
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    await runDailySenses(MONDAY_RUN);

    expect(rerun.runDetectorPass.mock.calls.map((c) => c[0])).toEqual(["ws-1", "ws-2"]);
    expect(storage.upsertWorkspaceSignal).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("detector pass failed for ws-1"), expect.any(Error));
    errors.mockRestore();
  }, 10_000);
});

describe("rescanWorkspace", () => {
  it("runs the ingest (fabric flag on) and the detector pass for that workspace, without being awaited", async () => {
    vi.stubEnv("PACE_SIGNAL_FABRIC_ENABLED", "true");
    expect(rescanWorkspace("ws-9")).toBeUndefined();
    await vi.waitFor(() => expect(rerun.runDetectorPass).toHaveBeenCalledWith("ws-9", expect.any(Date)));
    expect(storage.getGithubInstallationByWorkspace).toHaveBeenCalledWith("ws-9");
    expect(rerun.runDetectorPass).toHaveBeenCalledTimes(1);
  });

  it("swallows a rejecting detector pass with its own error log", async () => {
    rerun.runDetectorPass.mockImplementation(async () => { throw new Error("boom"); });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => rescanWorkspace("ws-9")).not.toThrow();
    await vi.waitFor(() =>
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("detector pass failed for ws-9"), expect.any(Error)),
    );
    errors.mockRestore();
  });
});
