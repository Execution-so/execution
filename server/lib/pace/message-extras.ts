import { eq, inArray } from "drizzle-orm";
import { agentActions, pulseMessageCitations, pulseVerifierVerdicts } from "@shared/schema";
import { db } from "../../db";
import { actionBelongsToMessage } from "./attach-proposed-actions";

type MessageRef = { id: string; role: string; createdAt: Date | string };

export interface MessageExtras {
  proposedActions:
    | { id: string; actionType: string; actionPayload: unknown; expiresAt: string; status: string; linked: boolean }[]
    | undefined;
  citations: (typeof pulseMessageCitations.$inferSelect)[];
  verdict: typeof pulseVerifierVerdicts.$inferSelect | null;
}

/**
 * What a saved Pace message carries besides its text: the actions it proposed,
 * its citations and the verifier's verdict. One query per table for the whole
 * page of messages, never one per message. The chat history and the Strategy
 * Room page both read it, so a room answer shows what the same answer shows in
 * chat.
 *
 * The caller has already checked that the conversation is the viewer's to read.
 */
export async function messageExtras(
  conversationId: string,
  messages: MessageRef[],
): Promise<(message: MessageRef) => MessageExtras> {
  const ids = messages.map((m) => m.id);
  if (ids.length === 0) return () => ({ proposedActions: undefined, citations: [], verdict: null });

  const [actions, citations, verdicts] = await Promise.all([
    db
      .select()
      .from(agentActions)
      .where(eq(agentActions.conversationId, conversationId))
      .orderBy(agentActions.proposedAt),
    db
      .select()
      .from(pulseMessageCitations)
      .where(inArray(pulseMessageCitations.messageId, ids))
      .orderBy(pulseMessageCitations.ref),
    db.select().from(pulseVerifierVerdicts).where(inArray(pulseVerifierVerdicts.messageId, ids)),
  ]);

  const citationsByMessage = new Map<string, typeof citations>();
  for (const row of citations) {
    if (!citationsByMessage.has(row.messageId)) citationsByMessage.set(row.messageId, []);
    citationsByMessage.get(row.messageId)!.push(row);
  }
  const verdictByMessage = new Map(verdicts.map((row) => [row.messageId, row]));

  return (message) => {
    // An action hangs under the assistant message that proposed it.
    const proposed = message.role === "assistant" ? actions.filter((a) => actionBelongsToMessage(a, message)) : [];
    return {
      proposedActions:
        proposed.length > 0
          ? proposed.map((a) => ({
              id: a.id,
              actionType: a.actionType,
              actionPayload: a.actionPayload,
              expiresAt: a.expiresAt instanceof Date ? a.expiresAt.toISOString() : String(a.expiresAt),
              status: a.status,
              linked: Boolean(a.linkedInitiativeId || a.linkedKeyResultId),
            }))
          : undefined,
      citations: citationsByMessage.get(message.id) ?? [],
      verdict: verdictByMessage.get(message.id) ?? null,
    };
  };
}
