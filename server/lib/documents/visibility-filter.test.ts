// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "crypto";
// "../../db" bypasses the vitest db-stub alias (which only matches the
// literal "../db" / "./db" strings) and resolves to the real server/db.ts.
// See vitest.config.ts for the long-form explanation.
import { db, pool } from "../../db";
import { workspaces, users, documents } from "@shared/schema";
import { documentVisibilityFilter } from "./visibility-filter";

describe("documentVisibilityFilter", () => {
  let ws: string;
  let userA: string;
  let userB: string;

  beforeEach(async () => {
    ws = randomUUID();
    userA = randomUUID();
    userB = randomUUID();
    for (const id of [userA, userB]) {
      await db.insert(users).values({
        id,
        email: `${id}@t.com`,
        fullName: "T",
        status: "active",
      } as any);
    }
    await db.insert(workspaces).values({
      id: ws,
      name: "T",
      slug: `t-${ws.slice(-8)}`,
      plan: "pro",
    } as any);
    // workspace-shared doc by userA
    await db.insert(documents).values({
      id: randomUUID(),
      workspaceId: ws,
      uploadedByUserId: userA,
      title: "shared",
      fileName: "shared.pdf",
      fileType: "pdf",
      fileSizeBytes: 1,
      storagePath: "x",
      visibility: "workspace",
    });
    // private doc by userA
    await db.insert(documents).values({
      id: randomUUID(),
      workspaceId: ws,
      uploadedByUserId: userA,
      title: "private-A",
      fileName: "a.pdf",
      fileType: "pdf",
      fileSizeBytes: 1,
      storagePath: "y",
      visibility: "private",
    });
    // private doc by userB
    await db.insert(documents).values({
      id: randomUUID(),
      workspaceId: ws,
      uploadedByUserId: userB,
      title: "private-B",
      fileName: "b.pdf",
      fileType: "pdf",
      fileSizeBytes: 1,
      storagePath: "z",
      visibility: "private",
    });
  });

  it("userA sees workspace doc + own private doc, NOT userB's private", async () => {
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: ws, currentUserId: userA }));
    const titles = rows.map((r) => r.title).sort();
    expect(titles).toEqual(["private-A", "shared"]);
  });

  it("userB sees workspace doc + own private doc, NOT userA's private", async () => {
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: ws, currentUserId: userB }));
    const titles = rows.map((r) => r.title).sort();
    expect(titles).toEqual(["private-B", "shared"]);
  });

  it("null currentUserId sees only workspace docs (no private leakage to anon callers)", async () => {
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: ws, currentUserId: null }));
    const titles = rows.map((r) => r.title);
    expect(titles).toEqual(["shared"]);
  });

  it("REGRESSION: existing workspace-shared docs (default backfill) remain visible to non-uploaders", async () => {
    // Insert a doc as if it predated the visibility migration (the migration
    // backfilled all existing rows to 'workspace'). Uploaded by userA.
    await pool.query(
      `INSERT INTO documents (id, workspace_id, uploaded_by_user_id, title, file_name, file_type, file_size_bytes, storage_path, visibility)
       VALUES (gen_random_uuid(), $1, $2, 'legacy-doc', 'l.pdf', 'pdf', 1, 'l', 'workspace')`,
      [ws, userA],
    );
    // userB (NOT the uploader) must still see it because visibility=workspace.
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: ws, currentUserId: userB }));
    expect(rows.map((r) => r.title)).toContain("legacy-doc");
  });

  it("does NOT leak docs from a different workspace", async () => {
    const otherWs = randomUUID();
    await db.insert(workspaces).values({
      id: otherWs,
      name: "Other",
      slug: `o-${otherWs.slice(-8)}`,
      plan: "pro",
    } as any);
    await db.insert(documents).values({
      id: randomUUID(),
      workspaceId: otherWs,
      uploadedByUserId: userA,
      title: "other-ws-doc",
      fileName: "o.pdf",
      fileType: "pdf",
      fileSizeBytes: 1,
      storagePath: "o",
      visibility: "workspace",
    });
    const rows = await db
      .select()
      .from(documents)
      .where(documentVisibilityFilter({ workspaceId: ws, currentUserId: userA }));
    const titles = rows.map((r) => r.title);
    expect(titles).not.toContain("other-ws-doc");
  });
});
