import { describe, it, expect, vi } from "vitest";
import { initiatives, insertInitiativeSchema } from "../../shared/schema";

// server/lib/auth (transitive via routes/initiatives) validates JWT_SECRET
// at module load. Mirror the pattern from initiatives-detail-kr-owner.test.ts.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

const { updateInitiativeSchema } = await import("../routes/initiatives");

describe("initiatives schema · blockerReason", () => {
  it("has blockerReason column", () => {
    expect("blockerReason" in initiatives).toBe(true);
  });

  it("insertInitiativeSchema accepts an optional blockerReason string", () => {
    const result = insertInitiativeSchema.safeParse({
      workspaceId: "ws1",
      teamId: "t1",
      title: "x",
      ownerId: "u1",
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      status: "blocked",
      blockerReason: "API rate limited",
    });
    expect(result.success).toBe(true);
  });

  it("insertInitiativeSchema accepts blockerReason as null", () => {
    const result = insertInitiativeSchema.safeParse({
      workspaceId: "ws1",
      teamId: "t1",
      title: "x",
      ownerId: "u1",
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      blockerReason: null,
    });
    expect(result.success).toBe(true);
  });

  it("updateInitiativeSchema accepts blockerReason on PATCH (regression: was silently stripped)", () => {
    const result = updateInitiativeSchema.safeParse({
      status: "blocked",
      blockerReason: "Vendor API down",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.blockerReason).toBe("Vendor API down");
    }
  });

  it("updateInitiativeSchema accepts blockerReason as null (clearing the reason)", () => {
    const result = updateInitiativeSchema.safeParse({ blockerReason: null });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.blockerReason).toBeNull();
    }
  });

  it("updateInitiativeSchema rejects blockerReason longer than 500 chars", () => {
    const result = updateInitiativeSchema.safeParse({
      blockerReason: "x".repeat(501),
    });
    expect(result.success).toBe(false);
  });
});
