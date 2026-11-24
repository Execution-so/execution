import { describe, it, expect, vi } from "vitest";

const spans = vi.hoisted(() => ({ value: false }));
vi.mock("./storage-scoped", () => ({ keyResultsSpanPlans: vi.fn(async () => spans.value) }));

import { krLinkGuard, planCreateGuards, planDeleteRefusal, planFieldsFrom } from "./edition-plans.public";

const run = async () => {
  const res = { statusCode: 0, body: undefined as unknown, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  const next = vi.fn();
  await krLinkGuard({ workspaceId: "ws", body: { krId: "a", relatedKrId: "b" } } as any, res as any, next);
  return { res, next };
};

// protects=in the free edition a plan stands on its own and Key Results link inside one plan only;
// fails_when=the public seam starts reading a parent plan from the body, refuses a plan's delete, or lets a link across plans through.
describe("the free edition's plan seam", () => {
  it("adds no fields to a new plan, no create guard and no delete refusal", async () => {
    expect(planCreateGuards).toEqual([]);
    expect(planFieldsFrom({ parentPlanId: "p1" })).toEqual({});
    expect(await planDeleteRefusal("p1", "ws")).toBeNull();
  });

  it("refuses a link between two plans with a 400", async () => {
    spans.value = true;
    const { res, next } = await run();
    expect(res.statusCode).toBe(400);
    expect(next).not.toHaveBeenCalled();
  });

  it("lets a link inside one plan through", async () => {
    spans.value = false;
    const { res, next } = await run();
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBe(0);
  });
});
