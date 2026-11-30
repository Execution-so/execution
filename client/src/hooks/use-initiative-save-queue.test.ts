/**
 * The per-initiative save queue (R8, eng re-run E1): one PATCH at a time per
 * id, queued bodies merge by key, ids run independently, jobs outlive the
 * component that queued them.
 */
import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { isRefused, useInitiativeSaveQueue } from "./use-initiative-save-queue";

const WS = "ws1";

type Call = { id: string; body: Record<string, unknown> };

/** PATCH handler that holds every response until release() is called. */
function holdPatches(status = 200) {
  const calls: Call[] = [];
  const gates: (() => void)[] = [];
  server.use(
    http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      calls.push({ id: params.id as string, body });
      await new Promise<void>((r) => gates.push(r));
      if (status !== 200) return HttpResponse.json({ success: false, error: "boom" }, { status });
      return HttpResponse.json({ success: true, data: { initiative: { id: params.id, ...body } } });
    }),
  );
  const release = async () => {
    await waitFor(() => expect(gates.length).toBeGreaterThan(0));
    await act(async () => {
      gates.shift()!();
    });
  };
  return { calls, release };
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useInitiativeSaveQueue(WS), { wrapper });
}

describe("useInitiativeSaveQueue", () => {
  // fails_when=a second PATCH for one initiative starts before the first settles
  it("runs PATCHes for one id in order, one at a time", async () => {
    const { calls, release } = holdPatches();
    const { result } = setup();
    let a!: Promise<unknown>;
    let b!: Promise<unknown>;
    act(() => {
      a = result.current.enqueue("i1", { status: "blocked" });
      b = result.current.enqueue("i1", { title: "New title" });
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(result.current.stateOf("i1")).toBe("saving");
    await release();
    await expect(a).resolves.toMatchObject({ status: "blocked" });
    await waitFor(() => expect(calls).toHaveLength(2));
    await release();
    await expect(b).resolves.toMatchObject({ title: "New title" });
    expect(calls.map((c) => c.body)).toEqual([{ status: "blocked" }, { title: "New title" }]);
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("saved"));
  });

  it("queued edits to the same field merge into the latest value", async () => {
    const { calls, release } = holdPatches();
    const { result } = setup();
    act(() => {
      void result.current.enqueue("i1", { title: "First" });
      void result.current.enqueue("i1", { status: "blocked" });
      void result.current.enqueue("i1", { status: "in_progress" });
    });
    await release();
    await release();
    await act(() => result.current.idle("i1"));
    expect(calls.map((c) => c.body)).toEqual([{ title: "First" }, { status: "in_progress" }]);
  });

  it("two ids run independently", async () => {
    const { calls, release } = holdPatches();
    const { result } = setup();
    act(() => {
      void result.current.enqueue("i1", { status: "blocked" });
      void result.current.enqueue("i2", { status: "completed" });
    });
    await waitFor(() => expect(calls.map((c) => c.id).sort()).toEqual(["i1", "i2"]));
    await release();
    await release();
  });

  it("a job enqueued before the caller unmounts still sends", async () => {
    const calls: Call[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push({ id: params.id as string, body });
        return HttpResponse.json({ success: true, data: { initiative: { id: params.id, ...body } } });
      }),
    );
    const { result, unmount } = setup();
    let p!: Promise<unknown>;
    act(() => {
      void result.current.enqueue("i1", { title: "One" });
      p = result.current.enqueue("i1", { title: "Two" });
    });
    unmount();
    await expect(p).resolves.toMatchObject({ title: "Two" });
    expect(calls.map((c) => c.body)).toEqual([{ title: "One" }, { title: "Two" }]);
  });

  // fails_when=a failed save is forgotten, or Try again sends something else
  it("a non-ok response rejects with its status, keeps error, and retry resends the same body", async () => {
    let status = 500;
    const calls: Record<string, unknown>[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(body);
        if (status !== 200) return HttpResponse.json({ success: false, error: "boom" }, { status });
        return HttpResponse.json({ success: true, data: { initiative: { id: params.id, ...body } } });
      }),
    );
    const { result } = setup();
    let p!: Promise<unknown>;
    act(() => {
      p = result.current.enqueue("i1", { status: "blocked" });
    });
    await expect(p).rejects.toMatchObject({ status: 500 });
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("error"));
    status = 200;
    act(() => result.current.retry("i1"));
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("saved"));
    expect(calls).toEqual([{ status: "blocked" }, { status: "blocked" }]);
  });

  // fails_when=a later success leaves an already saved key in the failed body, so Try again reverts it (F3)
  it("a later success drops its keys from the failed body, so Try again never sends an older value", async () => {
    let fail = true;
    const calls: Record<string, unknown>[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(body);
        if (fail) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
        return HttpResponse.json({ success: true, data: { initiative: { id: params.id, ...body } } });
      }),
    );
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { title: "Old" }).catch(() => {}));
    await act(() => result.current.enqueue("i1", { progressPercentage: 40 }).catch(() => {}));
    fail = false;
    await act(() => result.current.enqueue("i1", { title: "Newer" }));
    expect(result.current.stateOf("i1")).toBe("error");
    act(() => result.current.retry("i1"));
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("saved"));
    expect(calls.at(-1)).toEqual({ progressPercentage: 40 });
  });

  // fails_when=a 4xx goes into the retry body or hides the server's reason (F4)
  it("a 4xx is refused with the server's message and is never resent by Try again", async () => {
    const calls: Record<string, unknown>[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(body);
        return HttpResponse.json({ success: false, error: "You can only assign to your teams" }, { status: 403 });
      }),
    );
    const { result } = setup();
    let p!: Promise<unknown>;
    act(() => {
      p = result.current.enqueue("i1", { teamId: "t2" });
    });
    await expect(p).rejects.toMatchObject({ status: 403 });
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("error"));
    expect(result.current.refusedOf("i1")).toBe("You can only assign to your teams");
    act(() => result.current.retry("i1"));
    expect(calls).toHaveLength(1);
  });
  /** PATCH handler answering each call with the next status in `statuses` (200 once they run out). */
  function answer(statuses: number[], error = "boom") {
    const calls: Record<string, unknown>[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(body);
        const status = statuses.shift() ?? 200;
        if (status === 0) return HttpResponse.error();
        if (status !== 200) return HttpResponse.json({ success: false, error }, { status });
        return HttpResponse.json({ success: true, data: { initiative: { id: params.id, ...body } } });
      }),
    );
    return calls;
  }

  // fails_when=a 5xx after a refusal keeps the refusal, so the save line hides Try again (8b item 1)
  it("a 5xx after a 4xx refusal clears the refusal and leaves a body to retry", async () => {
    const calls = answer([403, 500]);
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch(() => {}));
    expect(result.current.refusedOf("i1")).toBe("boom");
    expect(result.current.hasFailed("i1")).toBe(false);
    await act(() => result.current.enqueue("i1", { title: "New" }).catch(() => {}));
    expect(result.current.refusedOf("i1")).toBeNull();
    expect(result.current.hasFailed("i1")).toBe(true);
    act(() => result.current.retry("i1"));
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("saved"));
    expect(calls).toEqual([{ teamId: "t2" }, { title: "New" }, { title: "New" }]);
  });

  // fails_when=a network error after a refusal keeps the refusal (8b item 1)
  it("a network error after a refusal clears the refusal too", async () => {
    answer([403, 0]);
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch(() => {}));
    await act(() => result.current.enqueue("i1", { title: "New" }).catch(() => {}));
    expect(result.current.refusedOf("i1")).toBeNull();
    expect(result.current.hasFailed("i1")).toBe(true);
  });

  // fails_when=a refusal after a failure hides the pending failed body (8b item 1)
  it("a refusal after a failure keeps the failed body to retry", async () => {
    answer([500, 403]);
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { title: "New" }).catch(() => {}));
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch(() => {}));
    expect(result.current.refusedOf("i1")).toBe("boom");
    expect(result.current.hasFailed("i1")).toBe(true);
  });

  // fails_when=401, 429 or 418 count as final refusals, or 400/404/409/422 as retryable (8b item 2)
  it.each([400, 403, 404, 409, 422])("a %i on a one-key body is a final refusal", async (status) => {
    answer([status]);
    const { result } = setup();
    let err: unknown;
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch((e) => void (err = e)));
    expect(isRefused(err)).toBe(true);
    expect(result.current.refusedOf("i1")).toBe("boom");
    expect(result.current.hasFailed("i1")).toBe(false);
  });
  it.each([401, 418, 429, 500, 503])("a %i is a retryable failure", async (status) => {
    answer([status]);
    const { result } = setup();
    let err: unknown;
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch((e) => void (err = e)));
    expect(isRefused(err)).toBe(false);
    expect(result.current.refusedOf("i1")).toBeNull();
    expect(result.current.hasFailed("i1")).toBe(true);
  });

  // fails_when=a 4xx on a merged body drops the valid fields in it (8b item 3)
  it("a 4xx on a body with more than one key keeps every key to retry and shows the server's message", async () => {
    const { calls, release } = holdPatches(403);
    const { result } = setup();
    let err: unknown;
    act(() => {
      void result.current.enqueue("i1", { status: "blocked" }).catch(() => {});
      void result.current.enqueue("i1", { teamId: "t2" }).catch((e) => void (err = e));
      void result.current.enqueue("i1", { ownerId: "u2" }).catch(() => {});
    });
    await release();
    await release();
    await act(() => result.current.idle("i1"));
    expect(calls[1].body).toEqual({ teamId: "t2", ownerId: "u2" });
    expect(isRefused(err)).toBe(false);
    expect(result.current.refusedOf("i1")).toBe("boom");
    expect(result.current.hasFailed("i1")).toBe(true);
    // The user picks an allowed team (in flight at once) and presses Try again: the owner follows, the old team does not.
    const ok = answer([]);
    act(() => {
      void result.current.enqueue("i1", { teamId: "t1" });
      result.current.retry("i1");
    });
    await act(() => result.current.idle("i1"));
    await waitFor(() => expect(result.current.stateOf("i1")).toBe("saved"));
    expect(ok).toEqual([{ teamId: "t1" }, { ownerId: "u2" }]);
    expect(result.current.refusedOf("i1")).toBeNull();
  });

  // fails_when=a 4xx on the date pair offers a Try again that would fail the same way (ruling F2-b, final review M6)
  it("a 4xx on a body of only startDate and endDate is a final refusal", async () => {
    answer([400]);
    const { result } = setup();
    let err: unknown;
    await act(() => result.current.enqueue("i1", { startDate: "2026-03-01", endDate: "2026-02-01" }).catch((e) => void (err = e)));
    expect(isRefused(err)).toBe(true);
    expect(result.current.refusedOf("i1")).toBe("boom");
    expect(result.current.hasFailed("i1")).toBe(false);
  });

  // fails_when=Try again sends a value an Undo queued after the failure is about to write (8b item 4)
  it("Try again drops every key a queued or in-flight Undo writes", async () => {
    const { result } = setup();
    answer([500]);
    await act(() => result.current.enqueue("i1", { title: "Mine", startDate: "2026-01-01" }).catch(() => {}));
    expect(result.current.hasFailed("i1")).toBe(true);
    const { calls, release } = holdPatches();
    act(() => {
      void result.current.enqueue("i1", { startDate: "2025-12-01", expected: { startDate: "2026-02-01" } });
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    // In flight: Try again must not resend startDate after it.
    act(() => result.current.retry("i1"));
    await release();
    await release();
    await act(() => result.current.idle("i1"));
    expect(calls.map((c) => c.body)).toEqual([
      { startDate: "2025-12-01", expected: { startDate: "2026-02-01" } },
      { title: "Mine" },
    ]);
  });
  it("Try again drops the keys of an Undo that is still queued", async () => {
    const { result } = setup();
    answer([500]);
    await act(() => result.current.enqueue("i1", { title: "Mine", endDate: "2026-03-01" }).catch(() => {}));
    const { calls, release } = holdPatches();
    act(() => {
      void result.current.enqueue("i1", { status: "blocked" });
      void result.current.enqueue("i1", { endDate: "2026-02-01", expected: { endDate: "2026-04-01" } });
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => result.current.retry("i1"));
    for (let n = 0; n < 3; n++) await release();
    await act(() => result.current.idle("i1"));
    expect(calls.map((c) => c.body)).toEqual([
      { status: "blocked" },
      { endDate: "2026-02-01", expected: { endDate: "2026-04-01" } },
      { title: "Mine" },
    ]);
  });

  // protects=8b item 5: a successful Undo clears a refusal and shows Saved, on purpose
  it("a successful Undo clears a panel refusal and shows Saved", async () => {
    answer([403, 200]);
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { teamId: "t2" }).catch(() => {}));
    expect(result.current.refusedOf("i1")).toBe("boom");
    await act(() => result.current.enqueue("i1", { endDate: "2026-02-01", expected: { endDate: "2026-04-01" } }));
    expect(result.current.refusedOf("i1")).toBeNull();
    expect(result.current.stateOf("i1")).toBe("saved");
  });

  // fails_when=a failed Undo turns an earlier Saved into idle (final review M5)
  it("a failed Undo leaves an earlier Saved as it was", async () => {
    answer([200, 409]);
    const { result } = setup();
    await act(() => result.current.enqueue("i1", { title: "Mine" }));
    expect(result.current.stateOf("i1")).toBe("saved");
    await act(() => result.current.enqueue("i1", { status: "blocked", expected: { status: "in_progress" } }).catch(() => {}));
    expect(result.current.stateOf("i1")).toBe("saved");
  });

  // protects=T3-d, E1
  it("a body with expected never merges: it runs after the edits queued before it, and later edits run after it", async () => {
    const { calls, release } = holdPatches();
    const { result } = setup();
    act(() => {
      void result.current.enqueue("i1", { title: "A" });
      void result.current.enqueue("i1", { status: "blocked" });
      void result.current.enqueue("i1", { status: "in_progress", expected: { status: "blocked" } });
      void result.current.enqueue("i1", { title: "B" });
    });
    for (let n = 0; n < 4; n++) await release();
    await act(() => result.current.idle("i1"));
    expect(calls.map((c) => c.body)).toEqual([
      { title: "A" },
      { status: "blocked" },
      { status: "in_progress", expected: { status: "blocked" } },
      { title: "B" },
    ]);
  });

  // protects=T8-a
  it("a failed body with expected rejects to its caller and leaves no error, no refusal and nothing to retry", async () => {
    const calls: Record<string, unknown>[] = [];
    server.use(
      http.patch(`/api/workspaces/${WS}/initiatives/:id`, async ({ request }) => {
        calls.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ success: false, error: "changed" }, { status: 409 });
      }),
    );
    const { result } = setup();
    let p!: Promise<unknown>;
    act(() => {
      p = result.current.enqueue("i1", { status: "blocked", expected: { status: "in_progress" } });
    });
    await expect(p).rejects.toMatchObject({ status: 409 });
    await act(() => result.current.idle("i1"));
    expect(result.current.stateOf("i1")).not.toBe("error");
    expect(result.current.refusedOf("i1")).toBeNull();
    act(() => result.current.retry("i1"));
    expect(calls).toHaveLength(1);
  });
});
