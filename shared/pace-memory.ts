/**
 * F5: the wire shape of the Memory page reads (server/lib/pace/memory/window.ts).
 * Every label and href is built in code from live, workspace-scoped reads.
 */
export type MemoryKind = "fact" | "observation" | "decision" | "preference";
export type MemoryOrigin = "noted_in_chat" | "proposed_overnight" | "you_wrote_this" | "saved_overnight";
export type WindowGroup = "workspace_teams" | "work" | "you";

export interface MemoryScopeRef {
  kind: "workspace" | "team" | "initiative" | "kr" | "user";
  label: string | null;
  href: string | null;
  /** The initiative or KR is gone (no FK on purpose, eng D8). */
  deleted: boolean;
}

/**
 * Where an edit may move a memory. An initiative or Key Result scope comes
 * from the evidence a memory was built on and is never picked by hand; "user"
 * is always the person making the change.
 */
export type MemoryScopeChoice = { kind: "workspace" } | { kind: "user" } | { kind: "team"; teamId: string };

export const MEMORY_KINDS = ["fact", "observation", "decision", "preference"] as const satisfies readonly MemoryKind[];

export interface MemoryEvidence {
  kind: "decision" | "checkin" | "signal" | "drift" | "message";
  label: string;
  href: string | null;
}

export interface WindowMemory {
  id: string;
  kind: MemoryKind;
  content: string;
  status: "confirmed" | "proposed";
  origin: MemoryOrigin;
  scope: MemoryScopeRef;
  createdAt: string;
  /** Null while last_confirmed_at still equals created_at. */
  lastUsedAt: string | null;
  /** The row's own user, or an owner or admin for a non-user row (spec D3). */
  canAct: boolean;
  /** Proposals only: days left of the 30, rounded up, never below 0 (7A). */
  expiresInDays?: number;
  /** Proposals and saved_overnight rows. */
  evidence?: MemoryEvidence[];
  /** Proposals only: the text of the one memory it would replace, else null. */
  replaces?: { text: string } | null;
}

export interface WindowPage {
  rows: WindowMemory[];
  nextCursor: string | null;
}

export interface WindowCounts {
  confirmed: number;
  pending: number;
  autoPromote: boolean;
}

/** One number for PaceChat's resume window and the where were we card's threshold. */
export const WHERE_WERE_WE_AFTER_MS = 24 * 60 * 60 * 1000;

/** GET /api/workspaces/:id/pace-memory/where-were-we answers { success: true, data: WhereWereWe | null }. */
export interface WhereWereWe {
  conversation: { id: string; title: string | null; lastActiveAt: string };
  /** The newest two titles, clipped at 80. */
  decisions: { total: number; titles: string[] };
  actions: { ran: number; waiting: number };
  memories: { saved: number; waiting: number };
}

export interface KnowledgeGroup {
  integrationType: string;
  /** The workspace's integrations row for this type (the admin knowledge routes key on it); null once disconnected. */
  integrationId: string | null;
  integrationName: string;
  rows: { id: string; key: string; value: string; source: string; scopeKind: string }[];
}
