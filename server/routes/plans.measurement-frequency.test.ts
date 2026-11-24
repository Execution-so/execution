/**
 * key_results.measurement_frequency takes weekly, biweekly or monthly, and
 * nothing else: at the API (the create schema reads its values from the enum)
 * and at the database (the column is the measurement_frequency enum).
 *
 * Real-DB test (same pattern as plans.kr-scoping.test.ts): the stub module id
 * is remapped to the real db as the FIRST mock.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { keyResults } from "@shared/schema";
import { eq } from "drizzle-orm";
import { createKeyResultSchema } from "./plans";

const valid = { title: "Activation", ownerId: "00000000-0000-4000-8000-000000000001" };

describe("createKeyResultSchema.measurementFrequency", () => {
  it.each(["weekly", "biweekly", "monthly"])("takes %s", (f) => {
    expect(createKeyResultSchema.safeParse({ ...valid, measurementFrequency: f }).success).toBe(true);
  });

  it.each(["daily", "", "WEEKLY"])("refuses %j", (f) => {
    expect(createKeyResultSchema.safeParse({ ...valid, measurementFrequency: f }).success).toBe(false);
  });
});

describe("key_results.measurement_frequency in the database", () => {
  let fx: TwoWorkspaceFixture;
  beforeAll(async () => {
    fx = await seedTwoWorkspaces();
  }, 30_000);
  afterAll(async () => {
    await fx.cleanup();
  });

  it("defaults to weekly", async () => {
    const [row] = await db.select().from(keyResults).where(eq(keyResults.id, fx.a.krId));
    expect(row.measurementFrequency).toBe("weekly");
  });

  it("refuses a value outside the three", async () => {
    const insert = db.insert(keyResults).values({
      objectiveId: fx.a.objectiveId,
      title: "Daily KR",
      ownerId: fx.userId,
      measurementFrequency: "daily" as never,
    });
    // 22P02: invalid input value for enum measurement_frequency.
    await expect(insert).rejects.toMatchObject({ cause: { code: "22P02" } });
  });
});
