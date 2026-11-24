/**
 * F3 Task 4.4: the wire shape of GET /api/workspaces/:id/agent-actions/overnight.
 * Every field is built in code from the agent_actions row and live DB reads
 * (narration lock); the model wrote only `observation`, already number-checked.
 */
export interface OvernightCardEntity {
  kind: "drift_finding" | "kr" | "initiative";
  id: string;
  title: string;
  href: string;
}

export interface OvernightCard {
  id: string;
  actionType: "auto_checkin" | "pace_call";
  /** drift | conflict | behind | blocked | at_risk | stale; drives the stamp (12A). */
  candidateKind: string;
  observation: string;
  facts: string[];
  /** Null when the entity is gone or belongs to another workspace. */
  entity: OvernightCardEntity | null;
  /** The KR an auto_checkin writes to (may differ from `entity`); null on pace_call rows. */
  keyResult: { id: string; title: string; href: string } | null;
  actionLabel: string;
  expiresAt: string;
}
