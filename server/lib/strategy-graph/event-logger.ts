import { db } from "../../db";
import { strategyEvents } from "@shared/schema";
import type { StrategyEvent } from "@shared/schema";

type StrategyEventType = StrategyEvent["eventType"];

interface LogEventParams {
  workspaceId: string;
  eventType: StrategyEventType;
  entityType?: string;
  entityId?: string;
  userId?: string;
  teamId?: string;
  source?: string;
  payload?: Record<string, unknown>;
  contextSnapshot?: Record<string, unknown>;
}

/**
 * Logs a strategy event. Fire-and-forget — never blocks the caller.
 * Errors are caught and logged to console, never thrown.
 */
export async function logStrategyEvent(params: LogEventParams): Promise<void> {
  try {
    await db.insert(strategyEvents).values({
      workspaceId: params.workspaceId,
      eventType: params.eventType,
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      userId: params.userId ?? null,
      teamId: params.teamId ?? null,
      source: params.source ?? "manual",
      payload: params.payload ?? null,
      contextSnapshot: params.contextSnapshot ?? null,
    });
  } catch (error) {
    console.error("[StrategyGraph] Failed to log event:", params.eventType, error);
  }
}
