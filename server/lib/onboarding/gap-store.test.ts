// server/lib/onboarding/gap-store.test.ts
// Real-DB test: imports "../../db" to bypass the vitest alias (../db → stub)
// and uses dotenv/config to load DATABASE_URL from .env locally.
// beforeAll seeds the test workspace (FK target); afterAll cleans up.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { db } from "../../db";
import { readGaps, workspaces } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { upsertReadGap, setReadGapDemand, aggregateReadGaps } from "./gap-store";

const WS = "00000000-0000-0000-0000-0000000000aa";

beforeAll(async () => {
  await db.insert(workspaces).values({
    id: WS,
    name: "GapStore Test Workspace",
    slug: "gap-store-test-ws",
    plan: "free",
  } as any).onConflictDoNothing();
});

afterAll(async () => {
  await db.delete(readGaps).where(eq(readGaps.workspaceId, WS));
  await db.delete(workspaces).where(eq(workspaces.id, WS));
});

describe("gap-store", () => {
  beforeEach(async () => { await db.delete(readGaps).where(eq(readGaps.workspaceId, WS)); });

  it("upsert dedupes on the unique key and increments occurrenceCount", async () => {
    const base = { workspaceId: WS, dataType: "metric" as const, tool: "amplitude", targetKey: "mau", targetPhrase: "monthly active users", reason: "not_found" as const, resolverVersion: "v1" };
    await upsertReadGap(base);
    await upsertReadGap({ ...base, targetPhrase: "MAU" }); // same key
    const rows = await db.select().from(readGaps).where(eq(readGaps.workspaceId, WS));
    expect(rows).toHaveLength(1);
    expect(rows[0].occurrenceCount).toBe(2);
  });

  it("two rows with a NULL resolverVersion dedupe into one (NULLS NOT DISTINCT, review L37)", async () => {
    const base = { workspaceId: WS, dataType: "metric" as const, tool: "mixpanel", targetKey: "dau", targetPhrase: "daily active users", reason: "not_found" as const, resolverVersion: null };
    await upsertReadGap(base);
    await upsertReadGap(base);
    const rows = await db.select().from(readGaps).where(and(eq(readGaps.workspaceId, WS), eq(readGaps.tool, "mixpanel")));
    expect(rows).toHaveLength(1);
    expect(rows[0].occurrenceCount).toBe(2);
  });

  it("different reason → separate row", async () => {
    await upsertReadGap({ workspaceId: WS, dataType: "metric", tool: "amplitude", targetKey: "mau", targetPhrase: "MAU", reason: "not_found", resolverVersion: "v1" });
    await upsertReadGap({ workspaceId: WS, dataType: "metric", tool: "amplitude", targetKey: "mau", targetPhrase: "MAU", reason: "scope", resolverVersion: "v1" });
    const rows = await db.select().from(readGaps).where(eq(readGaps.workspaceId, WS));
    expect(rows).toHaveLength(2);
  });

  it("setReadGapDemand flips demand true", async () => {
    await upsertReadGap({ workspaceId: WS, dataType: "metric", tool: "stripe", targetKey: "mrr", targetPhrase: "MRR", reason: "ambiguous", resolverVersion: "v1" });
    const [row] = await db.select().from(readGaps).where(eq(readGaps.workspaceId, WS));
    await setReadGapDemand(row.id, WS);
    const [after] = await db.select().from(readGaps).where(eq(readGaps.id, row.id));
    expect(after.demand).toBe(true);
  });

  it("upsertReadGap with demand:true sets demand on insert", async () => {
    await upsertReadGap({ workspaceId: WS, dataType: "metric", tool: "posthog", targetKey: "wau", targetPhrase: "Weekly active users", reason: "wrong_value", resolverVersion: "v1", demand: true });
    const [row] = await db.select().from(readGaps).where(and(eq(readGaps.workspaceId, WS), eq(readGaps.tool, "posthog")));
    expect(row.demand).toBe(true);
    expect(row.reason).toBe("wrong_value");
  });

  it("a later demand:true upsert keeps demand true and bumps occurrenceCount", async () => {
    const base = { workspaceId: WS, dataType: "metric" as const, tool: "posthog", targetKey: "dau", targetPhrase: "Daily active users", reason: "wrong_value" as const, resolverVersion: "v1" };
    await upsertReadGap({ ...base, demand: true });
    await upsertReadGap({ ...base, demand: true });
    const [row] = await db.select().from(readGaps).where(and(eq(readGaps.workspaceId, WS), eq(readGaps.tool, "posthog")));
    expect(row.demand).toBe(true);
    expect(row.occurrenceCount).toBe(2);
  });

  it("a demand:false upsert never downgrades an existing demanded gap", async () => {
    const base = { workspaceId: WS, dataType: "metric" as const, tool: "stripe", targetKey: "mrr", targetPhrase: "MRR", reason: "wrong_value" as const, resolverVersion: "v1" };
    await upsertReadGap({ ...base, demand: true });
    await upsertReadGap({ ...base }); // no demand
    const [row] = await db.select().from(readGaps).where(and(eq(readGaps.workspaceId, WS), eq(readGaps.tool, "stripe")));
    expect(row.demand).toBe(true);
  });
});
