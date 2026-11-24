import { db } from "../../db";
import { documents, documentInsights } from "@shared/schema";
import type { Document, InsertDocument, DocumentInsight, InsertDocumentInsight } from "@shared/schema";
import { eq, and, desc, sql } from "drizzle-orm";
import { documentVisibilityFilter } from "./visibility-filter";

export async function createDocument(data: InsertDocument): Promise<Document> {
  const result = await db.insert(documents).values(data).returning();
  return result[0];
}

/**
 * Read a single document by ID, scoped to the caller's workspace + visibility.
 *
 * D14: callers MUST pass `currentUserId` (and `workspaceId`) so private docs
 * owned by other users are invisible. Pass `currentUserId = null` only when
 * the caller is genuinely anonymous (e.g. Slack bot with no app user
 * mapping) — that mode hides ALL private docs.
 *
 * Returns `undefined` for missing rows AND for rows the caller can't see —
 * this is intentional (zero-leakage: callers can't distinguish "doesn't exist"
 * from "exists but you can't see it").
 */
export async function getDocument(
  id: string,
  scope: { workspaceId: string; currentUserId: string | null },
): Promise<Document | undefined> {
  const result = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, id),
        eq(documents.isDeleted, false),
        documentVisibilityFilter(scope),
      ),
    )
    .limit(1);
  return result[0];
}

export async function getWorkspaceDocuments(
  workspaceId: string,
  currentUserId: string | null,
  opts?: { teamId?: string; documentType?: string; limit?: number; offset?: number }
): Promise<{ documents: Document[]; total: number }> {
  // D14: visibility filter handles workspaceId + private-vs-workspace gating.
  const conditions = [
    documentVisibilityFilter({ workspaceId, currentUserId }),
    eq(documents.isDeleted, false),
  ];

  if (opts?.teamId) {
    conditions.push(eq(documents.teamId, opts.teamId));
  }
  if (opts?.documentType) {
    conditions.push(eq(documents.documentType, opts.documentType as any));
  }

  const [docs, countResult] = await Promise.all([
    db
      .select()
      .from(documents)
      .where(and(...conditions))
      .orderBy(desc(documents.createdAt))
      .limit(opts?.limit ?? 50)
      .offset(opts?.offset ?? 0),
    db
      .select({ count: sql<number>`count(*)` })
      .from(documents)
      .where(and(...conditions)),
  ]);

  return { documents: docs, total: Number(countResult[0]?.count ?? 0) };
}

export async function updateDocument(
  id: string,
  data: Partial<Pick<Document, "title" | "documentType" | "freshness" | "teamId" | "processingStatus" | "processedAt" | "processingError" | "extractedTextLength" | "processingTokensUsed">>
): Promise<Document | undefined> {
  const result = await db
    .update(documents)
    .set({ ...data, updatedAt: new Date() } as any)
    .where(eq(documents.id, id))
    .returning();
  return result[0];
}

export async function softDeleteDocument(id: string): Promise<void> {
  // Get the document to clean up physical file
  const [doc] = await db
    .select({ storagePath: documents.storagePath })
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1);

  await db
    .update(documents)
    .set({ isDeleted: true, updatedAt: new Date() })
    .where(eq(documents.id, id));

  // Clean up physical file asynchronously (best-effort)
  if (doc?.storagePath) {
    import("fs/promises").then((fs) => {
      fs.unlink(doc.storagePath).catch(() => {});
    });
  }
}

export async function createDocumentInsight(data: InsertDocumentInsight): Promise<DocumentInsight> {
  const result = await db.insert(documentInsights).values(data).returning();
  return result[0];
}

/**
 * Read the latest insights row for a document, scoped by visibility.
 *
 * D14: insights inherit their parent document's visibility. Caller passes
 * the workspace + currentUserId so a private doc owned by a different user
 * returns `undefined` instead of leaking insights through the back door.
 */
export async function getDocumentInsights(
  documentId: string,
  scope: { workspaceId: string; currentUserId: string | null },
): Promise<DocumentInsight | undefined> {
  const result = await db
    .select({
      id: documentInsights.id,
      documentId: documentInsights.documentId,
      workspaceId: documentInsights.workspaceId,
      summary: documentInsights.summary,
      themes: documentInsights.themes,
      goals: documentInsights.goals,
      decisions: documentInsights.decisions,
      risks: documentInsights.risks,
      dependencies: documentInsights.dependencies,
      metrics: documentInsights.metrics,
      keyQuotes: documentInsights.keyQuotes,
      version: documentInsights.version,
      createdAt: documentInsights.createdAt,
      updatedAt: documentInsights.updatedAt,
    })
    .from(documentInsights)
    .innerJoin(documents, eq(documents.id, documentInsights.documentId))
    .where(
      and(
        eq(documentInsights.documentId, documentId),
        documentVisibilityFilter(scope),
      ),
    )
    .orderBy(desc(documentInsights.version))
    .limit(1);
  return result[0];
}

export async function getWorkspaceDocumentInsights(
  workspaceId: string,
  currentUserId: string | null,
  opts?: { teamId?: string; limit?: number }
): Promise<Array<DocumentInsight & { documentTitle: string; documentType: string | null; freshness: string | null; documentCreatedAt: Date }>> {
  // D14: visibility filter joins through documents so private docs owned by
  // other users (and their insights) are hidden.
  const conditions = [
    documentVisibilityFilter({ workspaceId, currentUserId }),
    eq(documents.isDeleted, false),
    eq(documents.processingStatus, "completed"),
  ];

  if (opts?.teamId) {
    conditions.push(eq(documents.teamId, opts.teamId));
  }

  const results = await db
    .select({
      id: documentInsights.id,
      documentId: documentInsights.documentId,
      workspaceId: documentInsights.workspaceId,
      summary: documentInsights.summary,
      themes: documentInsights.themes,
      goals: documentInsights.goals,
      decisions: documentInsights.decisions,
      risks: documentInsights.risks,
      dependencies: documentInsights.dependencies,
      metrics: documentInsights.metrics,
      keyQuotes: documentInsights.keyQuotes,
      version: documentInsights.version,
      createdAt: documentInsights.createdAt,
      updatedAt: documentInsights.updatedAt,
      documentTitle: documents.title,
      documentType: documents.documentType,
      freshness: documents.freshness,
      documentCreatedAt: documents.createdAt,
    })
    .from(documentInsights)
    .innerJoin(documents, eq(documents.id, documentInsights.documentId))
    .where(and(...conditions))
    .orderBy(desc(documents.createdAt))
    .limit(opts?.limit ?? 20);

  return results;
}
