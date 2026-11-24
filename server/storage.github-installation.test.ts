/**
 * Real-DB test for C7 (docs/code-review-2026-07-07.md): the GitHub install
 * callback trusted the query's installation_id, and upsertGithubInstallation
 * moved an EXISTING installation row to the caller's workspace on conflict.
 * Installation ids are small sequential integers, so any member of any
 * workspace could hijack another tenant's installation (read its private
 * repos, redirect its webhooks) by minting a state for their own workspace.
 *
 * Contract under test, at the data layer so every caller is covered: an
 * installation already bound to another workspace is never re-bound; the
 * helper returns undefined and the row is untouched. Same-workspace re-runs
 * (setup_action=update) still refresh the account fields.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";

vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { db } from "../server/db";
import { githubInstallations } from "@shared/schema";
import { eq } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { upsertGithubInstallation } from "./storage";

let fx: TwoWorkspaceFixture;
// Unique per run so parallel suites never collide on the installation_id unique index.
const INSTALL_ID = String(900_000_000 + Math.floor(Math.random() * 1_000_000));

async function row() {
  const [r] = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.installationId, INSTALL_ID));
  return r ?? null;
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(githubInstallations).values({
    workspaceId: fx.a.workspaceId,
    installationId: INSTALL_ID,
    accountLogin: "victim-org",
    accountType: "Organization",
    installedByUserId: fx.userId,
  });
}, 30_000);

afterAll(async () => {
  // Workspace delete cascades to github_installations.
  await fx.cleanup();
});

describe("upsertGithubInstallation", () => {
  it("refuses to move an installation that belongs to another workspace and leaves the row untouched", async () => {
    const result = await upsertGithubInstallation({
      workspaceId: fx.b.workspaceId,
      installationId: INSTALL_ID,
      accountLogin: "attacker-claims",
      accountType: "User",
      installedByUserId: fx.userId,
    });

    expect(result).toBeUndefined();
    const after = await row();
    expect(after?.workspaceId).toBe(fx.a.workspaceId);
    expect(after?.accountLogin).toBe("victim-org");
  });

  it("still refreshes account fields for the owning workspace (re-install / setup_action=update)", async () => {
    const result = await upsertGithubInstallation({
      workspaceId: fx.a.workspaceId,
      installationId: INSTALL_ID,
      accountLogin: "victim-org-renamed",
      accountType: "Organization",
    });

    expect(result?.workspaceId).toBe(fx.a.workspaceId);
    expect((await row())?.accountLogin).toBe("victim-org-renamed");
  });

  it("creates a row for an installation nobody has bound yet", async () => {
    const freshId = `${INSTALL_ID}1`;
    const result = await upsertGithubInstallation({
      workspaceId: fx.b.workspaceId,
      installationId: freshId,
      accountLogin: "new-org",
      accountType: "Organization",
    });

    expect(result?.workspaceId).toBe(fx.b.workspaceId);
    await db.delete(githubInstallations).where(eq(githubInstallations.id, result!.id));
  });
});
