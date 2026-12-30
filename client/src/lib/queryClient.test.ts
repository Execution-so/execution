import { describe, it, expect, beforeEach, vi } from "vitest";
import { getAuthHeaders } from "./queryClient";

describe("getAuthHeaders", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns an Authorization bearer header when a token is present", () => {
    localStorage.setItem("accessToken", "test-token-123");
    expect(getAuthHeaders()).toEqual({ Authorization: "Bearer test-token-123" });
  });

  it("returns an empty object when no token is present", () => {
    expect(getAuthHeaders()).toEqual({});
  });
});

// protects=a locked workspace's refused write shows one toast and refetches the trial status (decision 0016);
// fails_when=the 402 check is dropped or a burst of refusals stacks toasts.
describe("refused writes in a locked workspace", () => {
  it("toasts once per burst under one id and refetches the trial status", async () => {
    const { toast } = await import("sonner");
    const toastSpy = vi.spyOn(toast, "error");
    const { queryClient, isTrialEnded } = await import("./queryClient");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const refuse = () =>
      queryClient
        .getMutationCache()
        .build(queryClient, { mutationFn: () => Promise.reject(new Error("402: This workspace's trial ended.")) })
        .execute(undefined)
        .catch(() => {});
    await refuse();
    await refuse();
    expect(toastSpy).toHaveBeenCalledWith("This workspace's trial ended.", { id: "trial-ended" });
    expect(new Set(toastSpy.mock.calls.map((c) => (c[1] as { id: string }).id))).toEqual(new Set(["trial-ended"]));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["billing", "trial"] });
    expect(isTrialEnded(new Error("500: boom"))).toBe(false);
  });

  // protects=a hook that calls fetch itself (no "402:" prefix) still tells the user why the write failed;
  // fails_when=the handler only reads the status prefix, so New conversation on the Pace page fails silently.
  it("toasts a raw fetch failure once the cached trial status says locked, and only then", async () => {
    const { toast } = await import("sonner");
    const toastSpy = vi.spyOn(toast, "error");
    const { queryClient } = await import("./queryClient");
    const fail = (message: string) =>
      queryClient
        .getMutationCache()
        .build(queryClient, { mutationFn: () => Promise.reject(new Error(message)) })
        .execute(undefined)
        .catch(() => {});
    localStorage.setItem("currentWorkspaceId", "ws1");
    queryClient.setQueryData(["billing", "trial", "ws1"], { locked: false });
    queryClient.setQueryData(["billing", "trial", "ws2"], { locked: true });
    toastSpy.mockClear();
    await fail("Failed to create conversation");
    expect(toastSpy).not.toHaveBeenCalled(); // another workspace's lock is not this one's
    queryClient.setQueryData(["billing", "trial", "ws1"], { locked: true });
    await fail("500: boom");
    expect(toastSpy).not.toHaveBeenCalled();
    await queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => Promise.reject(new Error("We could not send your request.")), meta: { ownsErrors: true } })
      .execute(undefined)
      .catch(() => {});
    expect(toastSpy).not.toHaveBeenCalled(); // an allowed write's own failure
    await fail("Failed to create conversation");
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining("deleted at least 90 days after the trial or plan ends"), { id: "trial-ended" });
    localStorage.removeItem("currentWorkspaceId");
  });
});
