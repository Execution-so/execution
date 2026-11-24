// Real-DB suite for the weekly detector pass: storage, the integration rows,
// the GitHub installation rows and the insight rows are real; only the GitHub,
// Linear and Jira list calls are stubbed (no live call). Run it on its own.

import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import type { IssueItem } from "../signal-reads";

// storage.ts imports "./db", which the vitest alias sends to the stub: send it to the real db.
vi.mock("../../dashboard/__mocks__/db-stub", async () => await import("../../../db"));

const reads = vi.hoisted(() => ({
  listWorkspaceOpenIssues: vi.fn(),
  listWorkspaceClosedItems: vi.fn(),
  listLinearIssues: vi.fn(),
  listJiraIssues: vi.fn(),
}));
vi.mock("../../integrations/github-app/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../integrations/github-app/client")>()),
  listWorkspaceOpenIssues: reads.listWorkspaceOpenIssues,
  listWorkspaceClosedItems: reads.listWorkspaceClosedItems,
}));
vi.mock("../../integrations/linear-sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../integrations/linear-sync")>()),
  listLinearIssues: reads.listLinearIssues,
}));
vi.mock("../../integrations/jira-sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../integrations/jira-sync")>()),
  listJiraIssues: reads.listJiraIssues,
}));

import { db, pool } from "../../../db";
import { workspaces, integrations, githubInstallations, pulseInsights } from "../../../../shared/schema";
import { eq, inArray } from "drizzle-orm";
import { listWorkspacePaceInsightsFeed } from "../../../storage";
import { runDetectorPass } from "./rerun";

const suffix = randomUUID().slice(-8);
const A = randomUUID();
const B = randomUUID();
const INSTALL_A = `rerun-a-${suffix}`;
const INSTALL_B = `rerun-b-${suffix}`;
const NOW = new Date();
const recent = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();

function open(prefix: string, n: number, unowned: number, projectId: string, projectName: string): IssueItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    assignee: i < unowned ? null : "sam",
    state: "open",
    closedOrMerged: false,
    updatedAt: recent,
    projectId,
    projectName,
  }));
}

const rowsOf = (ws: string) => db.select().from(pulseInsights).where(eq(pulseInsights.workspaceId, ws));
let bRowBefore: typeof pulseInsights.$inferSelect;

beforeAll(async () => {
  await db.insert(workspaces).values([
    { id: A, name: `Rerun A ${suffix}`, slug: `rerun-a-${suffix}` },
    { id: B, name: `Rerun B ${suffix}`, slug: `rerun-b-${suffix}` },
  ] as any);
  await db.insert(integrations).values([A, B].map((workspaceId) => ({
    workspaceId, integrationType: "linear", credentials: {}, status: "active" as const, substrate: "native" as const,
  })));
  await db.insert(githubInstallations).values([
    { workspaceId: A, installationId: INSTALL_A, accountLogin: "acme", accountType: "Organization" },
    { workspaceId: B, installationId: INSTALL_B, accountLogin: "other", accountType: "Organization" },
  ]);
  [bRowBefore] = await db.insert(pulseInsights).values({
    workspaceId: B, insightType: "risk", title: "B's own row", severity: "low",
    relatedEntityType: "workspace", relatedEntityId: B,
  }).returning();
});

afterAll(async () => {
  // Integrations, installations and insights cascade with the workspace.
  await db.delete(workspaces).where(inArray(workspaces.id, [A, B]));
  await pool.end();
});

beforeEach(() => {
  vi.clearAllMocks();
  reads.listWorkspaceOpenIssues.mockResolvedValue({ items: open("gh", 23, 5, "payments-api", "payments-api"), capped: false });
  reads.listWorkspaceClosedItems.mockResolvedValue({ items: [], complete: true });
  reads.listLinearIssues.mockResolvedValue({ items: open("lin", 17, 7, "pj1", "Web"), capped: false });
  reads.listJiraIssues.mockResolvedValue({ items: [], capped: false });
});

describe("runDetectorPass (real DB)", () => {
  it("one pass raises the two insights for A; a concurrent pass for A answers busy and reads nothing", async () => {
    const [first, second] = await Promise.all([runDetectorPass(A, NOW), runDetectorPass(A, NOW)]);

    expect(first).toEqual({ raised: 2 });
    expect(second).toEqual({ raised: 0, busy: true });
    expect(reads.listLinearIssues).toHaveBeenCalledTimes(1);

    const rows = await rowsOf(A);
    expect(rows.map((r) => [r.insightType, r.title, r.description, r.severity, r.relatedEntityType, r.relatedEntityId]).sort()).toEqual([
      ["risk", "12 of 40 open issues in GitHub and Linear have no owner", "From your connected GitHub and Linear. Pace counts again every Monday.", "low", "workspace", A],
      ["velocity_change", "23 items in payments-api moved in the last 14 days and none closed", "From GitHub. Pace counts again every Monday.", "medium", "workspace", A],
    ]);
  });

  it("read only A's tools, and left B's rows and B's feed untouched", async () => {
    // The calls of the pass above were cleared: run a pass B would notice, if it read B.
    await runDetectorPass(A, NOW);
    expect(reads.listLinearIssues.mock.calls).toEqual([[A]]);
    expect(reads.listWorkspaceOpenIssues.mock.calls.map((c) => c[0])).toEqual([INSTALL_A]);
    expect(reads.listWorkspaceClosedItems.mock.calls.map((c) => c[0])).toEqual([INSTALL_A]);

    expect(await rowsOf(B)).toEqual([bRowBefore]);
    const feedB = await listWorkspacePaceInsightsFeed(B, 50);
    expect(feedB.map((r) => r.id)).toEqual([bRowBefore.id]);
    const feedA = await listWorkspacePaceInsightsFeed(A, 50);
    expect(feedA).toHaveLength(2);
  });

  it("a second pass inside the dedup window raises nothing", async () => {
    expect(await runDetectorPass(A, NOW)).toEqual({ raised: 0 });
    expect(await rowsOf(A)).toHaveLength(2);
  });
});
