import { describe, it, expect, beforeEach } from "vitest";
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
