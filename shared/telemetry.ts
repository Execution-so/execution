import { z } from "zod";

/**
 * The anonymous usage ping, whole. A self-hosted install sends this once a day
 * (server/lib/telemetry.ts) and the receiver refuses anything that is not
 * exactly this shape, so a field cannot be added on one side alone.
 *
 * No names, no emails, no addresses, no content: an id that cannot be turned
 * back into anything on the server, a version, and row counts.
 * TELEMETRY_DISABLED=true in .env stops it.
 */
const count = z.number().int().min(0);

export const telemetryPingSchema = z
  .object({
    /** sha256 of the install's first workspace id. */
    installId: z.string().regex(/^[0-9a-f]{64}$/),
    version: z.string().min(1).max(40),
    counts: z
      .object({
        workspaces: count,
        users: count,
        plans: count,
        keyResults: count,
        initiatives: count,
        checkins: count,
        paceMessages: count,
        githubInstallations: count,
        linearConnections: count,
        jiraConnections: count,
      })
      .strict(),
  })
  .strict();

export type TelemetryPing = z.infer<typeof telemetryPingSchema>;
