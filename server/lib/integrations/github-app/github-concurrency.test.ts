import { describe, it, expect, beforeEach } from "vitest";
import {
  withGithubSearchSlot,
  MAX_CONCURRENT_GITHUB_SEARCH,
  _resetGithubSearchSlotsForTests,
} from "./github-concurrency";

describe("withGithubSearchSlot", () => {
  beforeEach(() => {
    _resetGithubSearchSlotsForTests();
  });

  it("never runs more than MAX concurrent fns for one workspace, and all complete", async () => {
    expect(MAX_CONCURRENT_GITHUB_SEARCH).toBe(5);

    let live = 0;
    let maxLive = 0;
    const gates: Array<() => void> = [];

    // Launch 8 concurrent operations. Each increments a live counter on entry,
    // then blocks on a manually-resolved promise until we release it.
    const ops = Array.from({ length: 8 }, () =>
      withGithubSearchSlot("ws_1", () => {
        live++;
        maxLive = Math.max(maxLive, live);
        return new Promise<void>((resolve) => {
          gates.push(() => {
            live--;
            resolve();
          });
        }).then(() => "done");
      }),
    );

    // Let microtasks settle so the first batch acquires slots.
    await new Promise((r) => setTimeout(r, 0));

    // Only MAX should be live (and have registered a gate).
    expect(maxLive).toBeLessThanOrEqual(MAX_CONCURRENT_GITHUB_SEARCH);
    expect(gates.length).toBe(MAX_CONCURRENT_GITHUB_SEARCH);

    // Release gates one at a time; each release should let exactly one queued
    // op start, never pushing live above MAX.
    while (gates.length > 0) {
      const next = gates.shift()!;
      next();
      await new Promise((r) => setTimeout(r, 0));
      expect(maxLive).toBeLessThanOrEqual(MAX_CONCURRENT_GITHUB_SEARCH);
    }

    const results = await Promise.all(ops);
    expect(results).toHaveLength(8);
    expect(results.every((r) => r === "done")).toBe(true);
    expect(live).toBe(0);
  });

  it("does not share a concurrency limit across different workspaceIds", async () => {
    let liveA = 0;
    let liveB = 0;
    let maxBoth = 0;
    const gates: Array<() => void> = [];

    const makeOp = (ws: string, inc: () => void, dec: () => void) =>
      withGithubSearchSlot(ws, () => {
        inc();
        maxBoth = Math.max(maxBoth, liveA + liveB);
        return new Promise<void>((resolve) => {
          gates.push(() => {
            dec();
            resolve();
          });
        });
      });

    // 5 ops on ws_A and 5 on ws_B = 10 total. If they shared a limit, only 5
    // could be live; because they're separate, all 10 should be live at once.
    const ops = [
      ...Array.from({ length: 5 }, () =>
        makeOp("ws_A", () => liveA++, () => liveA--),
      ),
      ...Array.from({ length: 5 }, () =>
        makeOp("ws_B", () => liveB++, () => liveB--),
      ),
    ];

    await new Promise((r) => setTimeout(r, 0));

    expect(maxBoth).toBe(10);
    expect(gates.length).toBe(10);

    gates.forEach((g) => g());
    await Promise.all(ops);
    expect(liveA).toBe(0);
    expect(liveB).toBe(0);
  });

  it("releases the slot even if fn throws", async () => {
    await expect(
      withGithubSearchSlot("ws_err", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    // A subsequent op on the same workspace should still acquire a slot and run.
    const ok = await withGithubSearchSlot("ws_err", async () => "recovered");
    expect(ok).toBe("recovered");
  });
});
